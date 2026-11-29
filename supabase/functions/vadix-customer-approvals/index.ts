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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!token) return reply(401, { error: "Sign in to your ZenVentora account first" });
    const user = await accountUser(token);
    if (!user?.id || !user?.email) return reply(401, { error: "Your ZenVentora session is invalid or expired" });

    const input = await req.json();
    const action = String(input.action || "");

    if (action === "customer-sites") {
      const sites = await db(
        "vadix_customer_sites?account_user_id=eq." + encodeURIComponent(user.id) + "&order=created_at.asc&select=id,customer_name,customer_email,website_url,provider,repository_owner,repository_name,repository_branch,project_root",
        "GET"
      );
      return reply(200, { sites: sites || [] });
    }

    if (action === "save-site") {
      const site = input.site || {};
      const websiteUrl = String(site.website_url || "");
      if (!/^https?:\/\//i.test(websiteUrl)) return reply(400, { error: "Enter a valid website URL" });
      const values = {
        account_user_id: user.id,
        customer_name: String(site.customer_name || user.user_metadata?.full_name || user.email).slice(0, 160),
        customer_email: user.email,
        website_url: websiteUrl.slice(0, 2048),
        provider: site.provider === "gitlab" ? "gitlab" : "github",
        repository_owner: String(site.repository_owner || "").slice(0, 200),
        repository_name: String(site.repository_name || "").slice(0, 200),
        repository_branch: String(site.repository_branch || "main").slice(0, 200),
        project_root: String(site.project_root || "/").slice(0, 500)
      };
      if (!values.repository_owner || !values.repository_name) return reply(400, { error: "A connected source repository is required for approval workflow" });
      const existing = await db("vadix_customer_sites?account_user_id=eq." + encodeURIComponent(user.id) + "&website_url=eq." + encodeURIComponent(websiteUrl) + "&select=id", "GET");
      const saved = existing?.length
        ? await db("vadix_customer_sites?id=eq." + existing[0].id, "PATCH", values)
        : await db("vadix_customer_sites", "POST", values);
      return reply(200, { site: Array.isArray(saved) ? saved[0] : saved });
    }

    if (action === "submit-approval") {
      const siteId = String(input.site_id || "");
      const snapshot = input.snapshot;
      if (!siteId || !snapshot || !Array.isArray(snapshot.files) || snapshot.files.length === 0) {
        return reply(400, { error: "Save your website changes before requesting approval" });
      }
      const siteRows = await db("vadix_customer_sites?id=eq." + encodeURIComponent(siteId) + "&account_user_id=eq." + encodeURIComponent(user.id) + "&select=id,customer_name,customer_email,website_url", "GET");
      const site = siteRows?.[0];
      if (!site) return reply(404, { error: "Website not found for this account" });
      const inserted = await db("vadix_approval_requests", "POST", {
        site_id: site.id,
        account_user_id: user.id,
        customer_name: site.customer_name,
        customer_email: user.email,
        website_url: site.website_url,
        snapshot
      });
      const requestRow = inserted?.[0];
      const resendKey = Deno.env.get("RESEND_API_KEY");
      const from = Deno.env.get("VADIX_FROM_EMAIL");
      const to = Deno.env.get("VADIX_ADMIN_EMAIL") || "sales@zenventora.in";
      let emailSent = false;
      if (resendKey && from) {
        const attachments = input.zip_base64 && input.zip_name
          ? [{ filename: String(input.zip_name).slice(0, 120), content: String(input.zip_base64) }]
          : [];
        const mail = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: "Bearer " + resendKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            from, to: [to],
            subject: "VADIX approval request — " + site.customer_name,
            html: "<p>A customer has submitted website changes for review.</p><p><b>Customer:</b> " + site.customer_name + "</p><p><b>Website:</b> " + site.website_url + "</p><p><b>Request:</b> " + requestRow.id + "</p><p>Open the VADIX Admin Panel to review and approve.</p>",
            attachments
          })
        });
        emailSent = mail.ok;
        if (!mail.ok) console.error("Resend notification failed", await mail.text());
      }
      return reply(200, { request: requestRow, email_sent: emailSent, message: "Approval request submitted" });
    }

    if (action === "admin-list") {
      if (!isAdmin(user.email)) return reply(403, { error: "Admin access required" });
      const requests = await db("vadix_approval_requests?status=in.(pending,in_review,approved,rejected)&order=submitted_at.desc&select=*", "GET");
      return reply(200, { requests });
    }

    if (action === "admin-update") {
      if (!isAdmin(user.email)) return reply(403, { error: "Admin access required" });
      const id = String(input.request_id || "");
      const status = String(input.status || "");
      if (!id || !["in_review", "approved", "rejected"].includes(status)) return reply(400, { error: "Invalid approval update" });
      const updated = await db("vadix_approval_requests?id=eq." + encodeURIComponent(id), "PATCH", {
        status, reviewed_at: new Date().toISOString(), reviewed_by: user.email,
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