"use client";
import { useEffect, useRef, useState } from "react";
import { STATES } from "@/core/customer/types";
import { MAX_UPLOAD_BYTES, ALLOWED_MIME, type Panel } from "@/core/uploadValidation";
import { jsonRequest, postJson, requestId } from "./api";
import { saveCapture,listCaptures,deleteCapture,type CaptureDraft } from "@/lib/offlineCapture";
const PANELS: { key:Panel; label:string }[] = [{key:"front",label:"Front of pack"},{key:"ingredients",label:"Ingredients"},{key:"nutrition",label:"Nutrition table"},{key:"declaration",label:"Dates & declarations"}];
export default function ScanUploader({ onRecord,userId }: { userId:string;onRecord:(id:string)=>void }) {
  const [state,setState]=useState(""); const [title,setTitle]=useState("");
  const [files,setFiles]=useState<Partial<Record<Panel,File>>>({}); const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState(""); const [error,setError]=useState("");
  const [drafts,setDrafts]=useState<CaptureDraft[]>([]);
  const reloadDrafts=()=>listCaptures(userId).then(setDrafts).catch(()=>{});
  useEffect(()=>{void reloadDrafts();},[userId]);
  const attempt=useRef<{key:string; id?:string; uploaded:Set<Panel>} | null>(null);
  function choose(panel:Panel,file?:File) {
    if (!file || busy) return;
    if (!(ALLOWED_MIME as readonly string[]).includes(file.type) || file.size>MAX_UPLOAD_BYTES || file.size===0) { setError("Choose a JPEG, PNG or WebP photo up to 8 MB. Convert HEIC photos to JPEG first."); return; }
    setError(""); setFiles(cur=>({...cur,[panel]:file})); attempt.current=null;
  }
  async function persistDraft(){
    const current=attempt.current??{key:requestId(),uploaded:new Set<Panel>()};attempt.current=current;
    await saveCapture({key:current.key,userId,state,title,files,id:current.id,uploaded:[...current.uploaded],updatedAt:new Date().toISOString()});
    await reloadDrafts();
  }
  async function keepOffline(){try{await persistDraft();setMessage("Photo draft saved on this device. Resume it here when the application server is reachable. Use the full scanner for on-device OCR.");}catch{setError("Local storage is unavailable or full. Keep this page open and retry the upload.");}}
  async function submit(event:React.FormEvent) {
    event.preventDefault(); if (busy || !state || !title.trim() || !Object.keys(files).length) return;
    setBusy(true); setError("");
    try {
      const current=attempt.current ?? {key:requestId(),uploaded:new Set<Panel>()}; attempt.current=current;
      await persistDraft().catch(()=>{});
      if(!navigator.onLine){await keepOffline();return;}
      setMessage("Creating your inspection record…");
      if (!current.id) current.id=(await postJson<{id:string}>("/api/customer/records",{state,category:title.trim(),requestId:current.key})).id;
      onRecord(current.id);
      await persistDraft().catch(()=>{});
      for (const panel of PANELS) {
        const file=files[panel.key]; if (!file || current.uploaded.has(panel.key)) continue;
        setMessage(`Saving ${panel.label.toLowerCase()}…`);
        const form=new FormData(); form.set("file",file); form.set("panel",panel.key);
        await jsonRequest(`/api/scans/${current.id}/images`,{method:"POST",body:form}); current.uploaded.add(panel.key);
        await persistDraft().catch(()=>{});
      }
      const phases=["Gemini Vision / preparing label panels…","Gemini Vision / reading declarations…","Gemini Vision / analysing nutrition…","Checking batch and state references…"];
      let phase=0;setMessage(phases[phase]);
      const timer=window.setInterval(()=>{phase=Math.min(phase+1,phases.length-1);setMessage(phases[phase]);},1500);
      try{await jsonRequest(`/api/scans/${current.id}/extract`,{method:"POST"});}finally{window.clearInterval(timer);}
      await deleteCapture(current.key).catch(()=>{});await reloadDrafts();
      onRecord(current.id); setMessage("Label captured. Check the source and extracted values below."); setFiles({}); attempt.current=null;
    } catch(e) { setError(`${(e as Error).message} ${attempt.current?.id?"Your record remains in history. Retry here to reuse it.":"The inspection has not started. Retry after fixing the database setup."}`); }
    finally { setBusy(false); }
  }
  return <section className="customer-card uploader" id="capture"><div className="section-kicker">01 / CAPTURE THE EVIDENCE</div><h2>One product. Every side.</h2><p className="muted">Use bright, even light. Keep small print in focus and capture all relevant panels for a fuller review.</p>
    <form onSubmit={submit}><div className="customer-form-grid"><label>Product Category<input required list="product-categories" maxLength={120} value={title} disabled={busy} onChange={e=>{setTitle(e.target.value);attempt.current=null;}} placeholder="Enter a product category" /><datalist id="product-categories"><option value="Chips"/><option value="Juice"/><option value="Biscuit"/><option value="Processed Item"/></datalist></label><label>Scan Location (Indian State)<select required value={state} disabled={busy} onChange={e=>{setState(e.target.value);attempt.current=null;}}><option value="">Select where you purchased it</option>{STATES.map(s=><option key={s}>{s}</option>)}</select></label></div>
    <div className="capture-grid">{PANELS.map(panel=><div className={`capture-tile ${files[panel.key]?"has-photo":""}`} key={panel.key} onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();choose(panel.key,event.dataTransfer.files[0]);}}>
      <span className="capture-index">{String(PANELS.indexOf(panel)+1).padStart(2,"0")}</span><h3>{panel.label}</h3><p className="muted">{files[panel.key]?.name ?? "Drop an image or choose a photo"}</p><div className="capture-actions"><label className="file-button">Take photo<input key={`${panel.key}-camera-${files[panel.key]?.name??""}`} type="file" accept="image/*" capture="environment" disabled={busy} onChange={e=>choose(panel.key,e.target.files?.[0])} aria-label={`Take ${panel.label} photo`} /></label><label className="file-button secondary-file">Upload<input key={`${panel.key}-upload-${files[panel.key]?.name??""}`} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>choose(panel.key,e.target.files?.[0])} aria-label={`Upload ${panel.label}`} /></label></div>
      {files[panel.key] && <button className="text-button" type="button" disabled={busy} onClick={()=>{setFiles(cur=>{const next={...cur};delete next[panel.key];return next;});attempt.current=null;}}>Remove photo</button>}
    </div>)}</div><div className="uploader-footer"><span className="font-mono text-xs text-muted">JPEG · PNG · WEBP / 8 MB PER PHOTO</span><button disabled={busy||!state||!title.trim()||!Object.keys(files).length} type="submit">{busy?"Inspecting…":`Inspect ${Object.keys(files).length || "your"} photo${Object.keys(files).length===1?"":"s"}`} <span aria-hidden="true">↗</span></button></div>
    <button type="button" className="secondary" disabled={busy||!state||!title.trim()||!Object.keys(files).length} onClick={keepOffline}>Save photo draft on this device</button>
    {message&&<p className="muted" role="status">{message}</p>}{error&&<p className="error" role="alert">{error}</p>}</form>
    {drafts.length>0&&<details open><summary>Saved photo drafts on this device / {drafts.length}</summary><p className="muted">Photos remain on this browser until uploaded or deleted. Drafts are listed only for the signed-in account. Resume and inspect to upload through the existing Gemini pipeline.</p><ul className="audit-list">{drafts.map(d=><li key={d.key}><strong>{d.title||"Untitled capture"}</strong><p>{d.state} · {new Date(d.updatedAt).toLocaleString("en-IN")} · {Object.keys(d.files).length} photos</p><button type="button" disabled={busy} onClick={()=>{setFiles(d.files);setState(d.state);setTitle(d.title);attempt.current={key:d.key,id:d.id,uploaded:new Set(d.uploaded)};setMessage("Draft restored. Select Inspect to resume.");}}>Resume draft</button><button type="button" className="secondary" disabled={busy} onClick={async()=>{await deleteCapture(d.key);await reloadDrafts();}}>Delete local draft</button></li>)}</ul></details>}
  </section>;
}
