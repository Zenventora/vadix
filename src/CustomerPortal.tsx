import { useCallback, useEffect, useRef, useState } from "react";
import { getZenVentoraAccount } from "./lib/zenventora-account";

const API_URL = "https://zcqncbdfurhlnspzziyd.supabase.co/functions/v1/vadix-customer-approvals";
const API_KEY = "sb_publishable_ymLV5njVvbll5eL9J_HP8g_7AfElGhz";

type Site = {
  id: string; customer_name: string; customer_email: string; website_url: string;
  provider: string; repository_owner: string; repository_name: string;
  repository_branch: string; project_root: string;
};
type RequestRow = {
  id: string; customer_name: string; customer_email: string; website_url: string;
  status: string; submitted_at: string; admin_notes?: string | null; snapshot?: any;
};

async function callApi(action: string, payload: Record<string, unknown> = {}) {
  const account = await getZenVentoraAccount();
  const token = account.getAccessToken();
  if (!token) throw new Error("ZenVentora session expired. Sign in again.");
  const response = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: API_KEY, Authorization: "Bearer " + token },
    body: JSON.stringify({ action, ...payload })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "VADIX server request failed (" + response.status + ")");
  return result;
}

export default function CustomerPortal({ user }: { user: any }) {
  const admin = String(user?.email || "").toLowerCase() === "sales@zenventora.in";
  const [sites, setSites] = useState<Site[]>([]);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [workingId, setWorkingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<Site | null>(null);\n  const [files, setFiles] = useState<Array<{path:string;size:number}>>([]);\n  const [selectedFile, setSelectedFile] = useState("");\n  const [fileContent, setFileContent] = useState("");\n  const [originalContent, setOriginalContent] = useState("");\n  const [viewport, setViewport] = useState("desktop");\n  const [editorBusy, setEditorBusy] = useState(false);\n  const frameRef = useRef<HTMLIFrameElement>(null);\n  const pendingHtml = useRef<((html:string)=>void)|null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    setBusy(true); setError("");
    try {
      if (admin) {
        const result = await callApi("admin-list");
        setRequests(Array.isArray(result.requests) ? result.requests : []);
      } else {
        const result = await callApi("list-sites");
        setSites(Array.isArray(result.sites) ? result.sites : []);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load VADIX portal data."); }
    finally { setBusy(false); }
  }, [admin]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type === "vadix-html" && pendingHtml.current) {
        pendingHtml.current(String(event.data.html || ""));
        pendingHtml.current = null;
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  async function openSite(site: Site) {
    setSelected(site); setFiles([]); setSelectedFile(""); setFileContent(""); setOriginalContent("");
    setEditorBusy(true); setError("");
    try {
      const result = await callApi("list-files", { site_id: site.id });
      setFiles(Array.isArray(result.files) ? result.files : []);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load assigned website files."); }
    finally { setEditorBusy(false); }
  }

  async function openFile(path: string) {
    if (!selected) return;
    setEditorBusy(true); setError("");
    try {
      const result = await callApi("read-file", { site_id: selected.id, file_path: path });
      setSelectedFile(path); setFileContent(result.content || ""); setOriginalContent(result.original_content || "");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open website page."); }
    finally { setEditorBusy(false); }
  }

  function previewHtml(content: string) {
    const runtime = `<script id="__vadix_editor_runtime">
      document.addEventListener("DOMContentLoaded", function () {
        document.body.contentEditable = "true";
        document.body.style.outline = "2px dashed #94a3b8";
      });
      window.addEventListener("message", function (event) {
        if (event.data && event.data.type === "vadix-get-html") {
          document.body.contentEditable = "false";
          var clone = document.documentElement.cloneNode(true);
          var runtime = clone.querySelector("#__vadix_editor_runtime");
          if (runtime) runtime.remove();
          var body = clone.querySelector("body");
          if (body) { body.removeAttribute("contenteditable"); body.removeAttribute("style"); }
          parent.postMessage({ type: "vadix-html", html: "<!doctype html>\\n" + clone.outerHTML }, "*");
          document.body.contentEditable = "true";
        }
      });
    </script>`;
    if (/<\\/body>/i.test(content)) return content.replace(/<\\/body>/i, runtime + "</body>");
    return content + runtime;
  }

  async function savePersistentDraft() {
    if (!selected || !selectedFile) return;
    setEditorBusy(true); setError(""); setNotice("");
    try {
      const html = await new Promise<string>((resolve, reject) => {
        if (!frameRef.current?.contentWindow) return reject(new Error("Preview is not ready"));
        pendingHtml.current = resolve;
        frameRef.current.contentWindow.postMessage({ type: "vadix-get-html" }, "*");
        window.setTimeout(() => { if (pendingHtml.current) { pendingHtml.current = null; reject(new Error("Could not read edited page")); } }, 3000);
      });
      await callApi("save-draft", { site_id: selected.id, file_path: selectedFile, content: html });
      setFileContent(html); setNotice("Draft saved securely on the server. It will remain available after refresh.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save draft."); }
    finally { setEditorBusy(false); }
  }

  async function updateRequest(row: RequestRow, status: "in_review" | "approved" | "rejected") {
    setWorkingId(row.id); setError(""); setNotice("");
    try {
      await callApi("admin-update", { request_id: row.id, status, admin_notes: notes[row.id] || "" });
      setNotice("Request status updated to " + status.replace("_", " ") + ".");
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update request."); }
    finally { setWorkingId(""); }
  }

  return <div className="zv-account-gate" style={{ alignItems: "flex-start", padding: "32px 16px" }}>
    <section className="zv-account-gate-card" style={{ width: "min(1100px, 96vw)", maxWidth: 1100, textAlign: "left" }}>
      <div style={{display:"flex",justifyContent:"space-between",gap:16,alignItems:"center",flexWrap:"wrap"}}>
        <div><div style={{fontSize:12,fontWeight:800,letterSpacing:2,color:"#64748b"}}>ZENVENTORA · VADIX</div>
          <h1 style={{margin:"8px 0"}}>{admin ? "Admin Approval Panel" : "Your Website Workspace"}</h1>
          <p style={{margin:0,color:"#64748b"}}>{user?.email} · {admin ? "Review customer website change requests" : "Only websites assigned to your ZenVentora account are shown here."}</p>
        </div>
        <div style={{display:"flex",gap:8}}><button className="button subtle" onClick={() => void refresh()} disabled={busy}>↻ Refresh</button>
          <button className="button subtle" onClick={() => void getZenVentoraAccount().then(a => a.signOut())}>Sign out</button></div>
      </div>
      {error && <div role="alert" style={{marginTop:18,padding:12,borderRadius:10,background:"#fff1f2",color:"#be123c"}}>{error}</div>}
      {notice && <div role="status" style={{marginTop:18,padding:12,borderRadius:10,background:"#ecfdf5",color:"#047857"}}>{notice}</div>}
      {busy ? <p style={{padding:30,color:"#64748b"}}>Loading your secure VADIX workspace…</p> : admin ?
        <div style={{marginTop:24,overflowX:"auto"}}>
          <h2 style={{fontSize:18}}>Approval Requests ({requests.length})</h2>
          {!requests.length ? <p style={{color:"#64748b"}}>No customer approval requests yet.</p> :
            <div style={{display:"grid",gap:14}}>{requests.map(row => <article key={row.id} style={{border:"1px solid #e2e8f0",borderRadius:12,padding:16}}>
              <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
                <div><b>{row.customer_name}</b><div style={{color:"#64748b",fontSize:13}}>{row.customer_email}</div><a href={row.website_url} target="_blank" rel="noreferrer">{row.website_url}</a></div>
                <span style={{padding:"5px 10px",borderRadius:20,background:"#f1f5f9",fontSize:12,height:"fit-content"}}>{row.status}</span>
              </div>
              <small style={{display:"block",color:"#64748b",marginTop:8}}>Submitted {new Date(row.submitted_at).toLocaleString()}</small>
              <label style={{display:"block",marginTop:12,fontSize:13}}>Admin notes<textarea rows={2} value={notes[row.id] ?? row.admin_notes ?? ""} onChange={e=>setNotes(v=>({...v,[row.id]:e.target.value}))} style={{display:"block",width:"100%",marginTop:6,padding:10,border:"1px solid #cbd5e1",borderRadius:8}} /></label>
              <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:12}}>
                <button className="button subtle" disabled={workingId===row.id} onClick={()=>void updateRequest(row,"in_review")}>Mark in review</button>
                <button className="button primary" disabled={workingId===row.id} onClick={()=>void updateRequest(row,"approved")}>Approve</button>
                <button className="button subtle" disabled={workingId===row.id} onClick={()=>void updateRequest(row,"rejected")}>Reject</button>
              </div>
              <details style={{marginTop:12}}><summary>Submitted change snapshot</summary><pre style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",maxHeight:260,overflow:"auto",fontSize:12,background:"#f8fafc",padding:12,borderRadius:8}}>{JSON.stringify(row.snapshot ?? {},null,2)}</pre></details>
            </article>)}</div>}
          <p style={{fontSize:12,color:"#b45309",marginTop:18}}>Approval here records the review decision only. Live publishing is intentionally not enabled until server-side GitHub App credentials and rollback handling are configured.</p>
        </div> :
        <div style={{marginTop:24}}>
          <h2 style={{fontSize:18}}>Assigned websites ({sites.length})</h2>
          {!sites.length ? <p style={{color:"#64748b"}}>No website is assigned to this account. Please contact sales@zenventora.in.</p> :
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))",gap:14}}>{sites.map(site=><article key={site.id} style={{border:"1px solid #e2e8f0",borderRadius:12,padding:18}}>
              <b>{site.customer_name}</b><p style={{margin:"8px 0",color:"#64748b",fontSize:13}}>{site.website_url}</p>
              <button className="button primary" onClick={()=>void openSite(site)}>Open assigned website</button>
            </article>)}</div>}
          {selected && <div style={{marginTop:18,border:"1px solid #cbd5e1",borderRadius:12,padding:16}}>
            <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap",alignItems:"center"}}>
              <div><b>{selected.customer_name}</b><p style={{margin:"6px 0"}}>{selected.website_url}</p><small style={{color:"#64748b"}}>Assigned repository: {selected.repository_owner}/{selected.repository_name} · {selected.repository_branch}</small></div>
              <button className="button subtle" onClick={()=>{setSelected(null);setSelectedFile("");}}>Close editor</button>
            </div>
            {editorBusy && <p style={{color:"#64748b"}}>Loading…</p>}
            <div style={{display:"grid",gridTemplateColumns:"minmax(180px,240px) 1fr",gap:12,marginTop:16}}>
              <div style={{border:"1px solid #e2e8f0",borderRadius:10,padding:10,maxHeight:420,overflow:"auto"}}>
                <b style={{fontSize:13}}>Website pages & assets</b>
                {files.filter(file=>/\\.html?$/i.test(file.path)).map(file=><button key={file.path} className="button subtle full" style={{marginTop:7,textAlign:"left"}} onClick={()=>void openFile(file.path)}>{file.path}</button>)}
                {!files.length && !editorBusy && <p style={{fontSize:12,color:"#64748b"}}>No editable files returned.</p>}
              </div>
              <div style={{minWidth:0}}>
                {selectedFile ? <>
                  <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",marginBottom:10}}>
                    <b style={{fontSize:13,marginRight:"auto"}}>{selectedFile}</b>
                    {["desktop","tablet","mobile"].map(mode=><button key={mode} className="button subtle small" onClick={()=>setViewport(mode)} aria-pressed={viewport===mode}>{mode}</button>)}
                    <button className="button primary small" disabled={editorBusy} onClick={()=>void savePersistentDraft()}>Save Draft</button>
                  </div>
                  <div style={{border:"1px solid #cbd5e1",borderRadius:10,overflow:"hidden",background:"#f8fafc"}}>
                    <iframe ref={frameRef} title="Website visual editor" sandbox="allow-scripts" srcDoc={previewHtml(fileContent)} style={{display:"block",width:viewport==="mobile"?375:viewport==="tablet"?768:"100%",maxWidth:"100%",height:520,margin:"0 auto",border:0,background:"#fff"}} />
                  </div>
                  <small style={{color:"#64748b"}}>Basic visual text editing is enabled in the isolated preview. Use Save Draft to persist changes on the VADIX server. No customer Git access or live publishing.</small>
                </> : <p style={{color:"#64748b"}}>Choose an HTML page to open it in the visual editor.</p>}
              </div>
            </div>
          </div>}
        </div>}
    </section>
  </div>;
}
