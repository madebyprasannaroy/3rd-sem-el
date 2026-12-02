"use client";
import { useEffect, useRef, useState } from "react";
import { ISSUES, STATES, type LabelEvidence } from "@/core/customer/types";
import { jsonRequest, postJson, requestId } from "./api";
export interface ComplaintSeed { scanId?:string; state?:string; evidence?:LabelEvidence; }
export default function ComplaintModal({seed,onClose,onSubmitted}:{seed:ComplaintSeed;onClose:()=>void;onSubmitted:(id:string)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);const form=useRef<HTMLFormElement>(null);
  const key=useRef("");const saved=useRef<string>();const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [receipt,setReceipt]=useState("");
  useEffect(()=>{const current=dialog.current;const previouslyFocused=document.activeElement as HTMLElement|null;current?.showModal();return()=>{current?.close();previouslyFocused?.focus();};},[]);
  async function submit(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault();if(busy||!form.current)return;setBusy(true);setError("");
    try {
      const data=new FormData(form.current);key.current ||=requestId();
      const scanId=String(data.get("scanId")??"").trim();
      const payload={productName:String(data.get("productName")),brand:String(data.get("brand")),batch:String(data.get("batch")),state:String(data.get("state")),city:String(data.get("city")),category:String(data.get("category")),description:String(data.get("description")),...(scanId?{scanId}:{}),requestId:key.current};
      if(!saved.current)saved.current=(await postJson<{id:string}>("/api/customer/complaints",payload)).id;
      const image=data.get("image");
      if(image instanceof File && image.size) {
        const upload=new FormData();upload.set("file",image);upload.set("panel","front");
        try {await jsonRequest(`/api/customer/complaints/${saved.current}/images`,{method:"POST",body:upload});}
        catch {setError("Your complaint was saved and sent to the inspector feed, but its optional image failed to upload. Retry to attach it; a second complaint will not be created.");setReceipt(saved.current);onSubmitted(saved.current);return;}
      }
      setReceipt(saved.current);onSubmitted(saved.current);
    } catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <dialog ref={dialog} className="complaint-dialog" aria-labelledby="complaint-title" onCancel={event=>{if(busy)event.preventDefault();else onClose();}}><div className="modal-heading"><div><span className="section-kicker">CUSTOMER REPORT / PRIVATE SUBMISSION</span><h2 id="complaint-title">File a product complaint</h2></div><button type="button" className="secondary" onClick={onClose} disabled={busy} aria-label="Close complaint form">×</button></div>
    {receipt&&!error?<div className="complaint-receipt" role="status"><span className="status-tag status-compliant">SUBMITTED</span><h3>Your report is on record.</h3><p className="font-mono">{receipt}</p><p>Saved in LabelLens and delivered to its inspector feed. This is not a filing with a government authority.</p><button onClick={onClose}>Return to workspace</button></div>:<form ref={form} onSubmit={submit}><fieldset disabled={busy||Boolean(saved.current)}><div className="customer-form-grid"><label>Product Name<input required name="productName" maxLength={120} defaultValue={seed.evidence?.productName??""}/></label><label>Brand<input required name="brand" maxLength={120} defaultValue={seed.evidence?.brand??""}/></label><label>Batch Number <span className="muted">(if readable)</span><input name="batch" maxLength={120} className="font-mono" defaultValue={seed.evidence?.batch??""}/></label><label>State Where Purchased<select required name="state" defaultValue={seed.state??""}><option value="">Select state / territory</option>{STATES.map(s=><option key={s}>{s}</option>)}</select></label><label>City / Area<input required name="city" maxLength={120}/></label><label>Issue Category<select required name="category" defaultValue=""><option value="">Select an issue</option>{ISSUES.map(s=><option key={s}>{s}</option>)}</select></label></div><label>Detailed Description<textarea required name="description" minLength={20} maxLength={4000} rows={5} placeholder="Describe what you observed and where you purchased the product. At least 20 characters."/></label><label>Attached scan ID <span className="muted">(optional, must belong to your account)</span><input name="scanId" className="font-mono" defaultValue={seed.scanId??""} placeholder="Existing inspection UUID"/></label></fieldset>
    <label>Attach label photo <span className="muted">(optional, JPEG/PNG/WebP up to 8 MB)</span><input name="image" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}/></label><p className="muted">Your report, description and attached label evidence are available to authorized LabelLens inspectors. Other account records remain private. Manufacturers receive only matched product/batch summaries.</p>{receipt&&<p className="font-mono text-xs">Saved complaint: {receipt}</p>}<button type="submit" disabled={busy}>{busy?"Submitting…":saved.current?"Retry image attachment":"Submit complaint"}</button></form>}{error&&<p className="error" role="alert">{error}</p>}
  </dialog>;
}
