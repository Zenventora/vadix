import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("VADIX_ALLOWED_ORIGIN") || "https://vadix.onrender.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}

async function accountUser(token: string) {
  const url = Deno.env.get("ACCOUNT_SUPABASE_URL");
  const key = Deno.env.get("ACCOUNT_SUPABASE_ANON_KEY");
  if (!url || !key) throw new Error("Missing account verification configuration");
  const response = await fetch(url + "/auth/v1/user", {
    headers: { apikey: key, Authorization: "Bearer " + token }
  });
  if (!response.ok) return null;
  return await response.json();
}

async function db(path: string, method: string, body?: unknown, prefer = "return=representation") {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Missing VADIX database service configuration");
  const response = await fetch(url + "/rest/v1/" + path, {
    method,
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      Prefer: prefer
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  if (!response.ok) throw new Error("Database request failed: " + text.slice(0, 500));
  return text ? JSON.parse(text) : null;
}

function isAdmin(email: string) {
  const allow = (Deno.env.get("VADIX_ADMIN_EMAILS") || "sales@zenventora.in")
    .split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  return allow.includes(email.toLowerCase());
}

async function githubRequest(path: string) {
  const token = Deno.env.get("VADIX_GITHUB_TOKEN");
  if (!token) throw new Error("Website editor is not configured yet: VADIX_GITHUB_TOKEN is missing");
  const response = await fetch("https://api.github.com" + path, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }
  });
  const text = await response.text();
  if (!response.ok) throw new Error("GitHub request failed (" + response.status + "): " + text.slice(0, 300));
  return text ? JSON.parse(text) : null;
}

async function ownedSite(siteId: string, email: string) {
  const rows = await db("vadix_customer_sites?id=eq." + encodeURIComponent(siteId) +
    "&customer_email=ilike." + encodeURIComponent(email) +
    "&select=id,customer_name,customer_email,website_url,repository_owner,repository_name,repository_branch,project_root", "GET");
  return rows?.[0] || null;
}

function safeRepoPath(value: unknown) {
  const path = String(value || "").replace(/^\\/+/, "");
  if (!path || path.includes("..") || path.includes("\\\\") || path.startsWith(".git/") ||
      !/^[a-zA-Z0-9_./@ -]+$/.test(path)) throw new Error("Invalid website file path");
  if (!/\\.(html?|css|js|json|svg|png|jpe?g|webp|gif|ico|woff2?|ttf)$/i.test(path)) {
    throw new Error("This file type is not available in the customer editor");
  }
  return path;
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char] || char);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return reply(401, { error: "Sign in to your ZenVentora account first" });
    const user = await accountUser(token);
    if (!user?.id || !user?.email) return reply(401, { error: "Your ZenVentora session is invalid or expired" });

    const email = String(user.email).trim().toLowerCase();
    const input = await req.json();
    const action = String(input.action || "");

    if (action === "list-sites") {
      const sites = await db(
        "vadix_customer_sites?customer_email=ilike." + encodeURIComponent(email) +
        "&select=id,customer_name,customer_email,website_url,provider,repository_owner,repository_name,repository_branch,project_root&order=customer_name.asc",
        "GET"
      );
      if (!Array.isArray(sites) || sites.length === 0) return reply(200, { sites: [], message: "No website has been assigned to this ZenVentora account yet." });
      for (const site of sites) {
        await db("vadix_customer_sites?id=eq." + encodeURIComponent(site.id) +
          "&customer_email=ilike." + encodeURIComponent(email), "PATCH", {
            account_user_id: user.id, updated_at: new Date().toISOString()
          });
      }
      return reply(200, { sites });
    }

    if (["list-files", "read-file", "save-draft", "list-drafts"].includes(action)) {
      const siteId = String(input.site_id || "");
      if (!siteId) return reply(400, { error: "Website assignment is required" });
      const site = await ownedSite(siteId, email);
      if (!site) return reply(404, { error: "Website not found for this account" });
      const owner = encodeURIComponent(site.repository_owner);
      const repo = encodeURIComponent(site.repository_name);
      const branch = encodeURIComponent(site.repository_branch || "main");
      const root = String(site.project_root || "").replace(/^\\/+|\\/+$/g, "");
      const tree = await githubRequest("/repos/" + owner + "/" + repo + "/git/trees/" + branch + "?recursive=1");
      if (tree.truncated) return reply(413, { error: "Repository is too large to browse in one request" });
      const prefix = root ? root + "/" : "";
      const editable = (tree.tree || []).filter((item: any) => item.type === "blob" &&
        String(item.path).startsWith(prefix) &&
        /\\.(html?|css|js|svg|png|jpe?g|webp|gif|ico|woff2?|ttf)$/i.test(item.path) &&
        !/(^|\\/)(node_modules|vendor|\.git|dist|build)(\\/|$)/i.test(item.path));
      if (action === "list-files") {
        return reply(200, { files: editable.map((item: any) => ({
          path: item.path.slice(prefix.length), size: item.size || 0
        })) });
      }
      if (action === "read-file") {
        const path = safeRepoPath(input.file_path);
        const fullPath = prefix + path;
        const file = await githubRequest("/repos/" + owner + "/" + repo + "/contents/" +
          fullPath.split("/").map(encodeURIComponent).join("/") + "?ref=" + branch);
        if (file.type !== "file" || !file.content) return reply(404, { error: "File not found" });
        const content = new TextDecoder().decode(Uint8Array.from(atob(file.content.replace(/\\s/g, "")), c => c.charCodeAt(0)));
        const draftRows = await db("vadix_customer_drafts?site_id=eq." + encodeURIComponent(site.id) +
          "&account_user_id=eq." + encodeURIComponent(user.id) +
          "&file_path=eq." + encodeURIComponent(path) + "&select=content,updated_at", "GET");
        const draft = draftRows?.[0];
        return reply(200, { path, content: draft?.content ?? content, original_content: content,
          draft_updated_at: draft?.updated_at ?? null, has_draft: Boolean(draft) });
      }
      if (action === "list-drafts") {
        const drafts = await db("vadix_customer_drafts?site_id=eq." + encodeURIComponent(site.id) +
          "&account_user_id=eq." + encodeURIComponent(user.id) + "&select=id,file_path,updated_at&order=updated_at.desc", "GET");
        return reply(200, { drafts });
      }
      const path = safeRepoPath(input.file_path);
      const content = input.content;
      if (typeof content !== "string" || new TextEncoder().encode(content).length > 2 * 1024 * 1024) {
        return reply(413, { error: "Draft content must be text and no larger than 2 MB" });
      }
      const exists = editable.some((item: any) => item.path === prefix + path);
      if (!exists) return reply(400, { error: "Only files in the assigned website repository can be drafted" });
      const saved = await db("vadix_customer_drafts?on_conflict=site_id,file_path", "POST", {
        site_id: site.id, account_user_id: user.id, file_path: path, content, updated_at: new Date().toISOString()
      }, "resolution=merge-duplicates,return=representation");
      return reply(200, { draft: saved?.[0], message: "Draft saved securely" });
    }

    // Site/repository assignments are managed by ZenVentora, never by customer-submitted data.
    if (action === "save-site") {
      if (!isAdmin(email)) return reply(403, { error: "Website assignments are managed by ZenVentora. Contact the admin team for changes." });
      return reply(409, { error: "Use the secured admin provisioning workflow to change a customer website assignment." });
    }

    if (action === "submit-approval") {
      const siteId = String(input.site_id || "");
      const snapshot = input.snapshot;
      if (!siteId || !snapshot || !Array.isArray(snapshot.files) || snapshot.files.length === 0) {
        return reply(400, { error: "Save your website changes before requesting approval" });
      }
      if (snapshot.files.length > 100) return reply(413, { error: "This approval contains too many files. Split the changes into smaller requests." });
      const totalBytes = snapshot.files.reduce((sum: number, file: any) =>
        sum + (typeof file?.content === "string" ? new TextEncoder().encode(file.content).length : 0), 0);
      if (totalBytes > 8 * 1024 * 1024) return reply(413, { error: "The approval snapshot is larger than 8 MB. Reduce the changes and try again." });

      const siteRows = await db("vadix_customer_sites?id=eq." + encodeURIComponent(siteId) +
        "&customer_email=ilike." + encodeURIComponent(email) +
        "&select=id,customer_name,customer_email,website_url", "GET");
      const site = siteRows?.[0];
      if (!site) return reply(404, { error: "Website not found for this account" });

      const zipBase64 = typeof input.zip_base64 === "string" ? input.zip_base64 : "";
      if (zipBase64.length > 10 * 1024 * 1024) return reply(413, { error: "The ZIP attachment is too large. Submit a smaller set of changes." });
      const inserted = await db("vadix_approval_requests", "POST", {
        site_id: site.id,
        account_user_id: user.id,
        customer_name: site.customer_name,
        customer_email: email,
        website_url: site.website_url,
        snapshot
      });
      const requestRow = inserted?.[0];
      const resendKey = Deno.env.get("RESEND_API_KEY");
      const from = Deno.env.get("VADIX_FROM_EMAIL");
      const to = Deno.env.get("VADIX_ADMIN_EMAIL") || "sales@zenventora.in";
      let emailSent = false;
      if (resendKey && from && requestRow?.id) {
        const attachments = zipBase64 && input.zip_name
          ? [{ filename: String(input.zip_name).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120), content: zipBase64 }]
          : [];
        const mail = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            from, to: [to],
            subject: "VADIX approval request — " + site.customer_name,
            html: "<p>A customer has submitted website changes for review.</p><p><b>Customer:</b> " + escapeHtml(site.customer_name) +
              "</p><p><b>Website:</b> " + escapeHtml(site.website_url) + "</p><p><b>Request:</b> " +
              escapeHtml(requestRow.id) + "</p><p>Open the VADIX Admin Panel to review and approve.</p>",
            attachments
          })
        });
        emailSent = mail.ok;
        if (!mail.ok) console.error("Resend notification failed", await mail.text());
      }
      return reply(200, { request: requestRow, email_sent: emailSent, message: "Approval request submitted" });
    }

    if (action === "admin-list") {
      if (!isAdmin(email)) return reply(403, { error: "Admin access required" });
      const requests = await db("vadix_approval_requests?order=submitted_at.desc&select=*", "GET");
      return reply(200, { requests });
    }

    if (action === "admin-update") {
      if (!isAdmin(email)) return reply(403, { error: "Admin access required" });
      const id = String(input.request_id || "");
      const status = String(input.status || "");
      if (!id || !["in_review", "approved", "rejected"].includes(status)) return reply(400, { error: "Invalid approval update" });
      const updated = await db("vadix_approval_requests?id=eq." + encodeURIComponent(id), "PATCH", {
        status, reviewed_at: new Date().toISOString(), reviewed_by: email,
        admin_notes: String(input.admin_notes || "").slice(0, 2000)
      });
      return reply(200, { request: updated?.[0] });
    }

    return reply(400, { error: "Unknown action" });
  } catch (error) {
    console.error(error);
    return reply(500, { error: error instanceof Error ? error.message : "Unexpected server error" });
  }
});
