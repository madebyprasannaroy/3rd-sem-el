"use client";
import { useCallback, useState, useRef } from "react";
import type { CustomerRecord,LabelEvidence,LabelAnalysis } from "@/core/customer/types";
import { readEvidence } from "@/core/customer/evidence";
import type { Field,Photo } from "@/repositories/scans";
import { useSyncedQuery } from "@/components/useSyncedQuery";
import LabelTools from "./LabelTools";
import RecordActions from "./RecordActions";
import ScanUploader from "./ScanUploader";
import MetrologyAuditCard from "./MetrologyAuditCard";
import NutritionHealthCard from "./NutritionHealthCard";
import AuthenticityCard from "./AuthenticityCard";
import ComplaintModal,{type ComplaintSeed} from "./ComplaintModal";
import { jsonRequest,postJson } from "./api";

interface Detail {record:CustomerRecord&{metadata:Record<string,unknown>};fields:Field[];photos:Photo[];}
const EDITABLE: {key:Exclude<keyof LabelEvidence,"basis">;label:string;placeholder?:string}[]=[
  {key:"productName",label:"Product Name"},{key:"brand",label:"Brand"},{key:"batch",label:"Batch Number"},{key:"fssai",label:"FSSAI Number"},
  {key:"netQuantity",label:"Net Quantity",placeholder:"100 g / 1 L"},{key:"mrp",label:"MRP",placeholder:"Amount in rupees"},{key:"taxes",label:"Tax declaration",placeholder:"Inclusive of all taxes"},
  {key:"manufacture",label:"Manufacture / Pack Date"},{key:"expiry",label:"Best Before / Use By"},{key:"manufacturer",label:"Manufacturer / Packer"},{key:"address",label:"Manufacturer Address"},{key:"contact",label:"Customer Care"},
  {key:"countryOfOrigin",label:"Country of Origin"},{key:"unitSalePrice",label:"Unit Sale Price"},{key:"barcode",label:"EAN / UPC Barcode"},{key:"qrCode",label:"QR Payload"},{key:"allergens",label:"Allergen Declaration"},{key:"vegNonVeg",label:"Veg / Non-Veg Text"},{key:"energy",label:"Energy (kcal)"},{key:"protein",label:"Protein"},{key:"carbohydrates",label:"Carbohydrates"},{key:"totalFat",label:"Total Fat"},{key:"fiber",label:"Dietary Fibre"},
  {key:"sugar",label:"Total Sugar",placeholder:"22 g"},{key:"addedSugar",label:"Declared Added Sugar",placeholder:"18 g"},{key:"sodium",label:"Sodium",placeholder:"300 mg"},{key:"saturatedFat",label:"Saturated Fat",placeholder:"3 g"},{key:"transFat",label:"Trans Fat",placeholder:"0 g"},{key:"servingSize",label:"Serving Size",placeholder:"30 g / 200 ml"},
];
function ScanResults({id,userId,onComplaint}:{id:string;userId:string;onComplaint:(seed:ComplaintSeed)=>void}) {
  const [revision,setRevision]=useState(0);
  const load=useCallback(()=>jsonRequest<Detail>(`/api/customer/records?id=${encodeURIComponent(id)}&revision=${revision}`),[id,revision]);
  const {data,error}=useSyncedQuery<Detail|null>(userId,null,load);
  if(error&&!data)return <section className="customer-card"><p className="error" role="alert">{error}</p><button onClick={()=>setRevision(v=>v+1)}>Retry record</button></section>;
  if(!data)return <section className="customer-card"><p role="status">Loading your inspection record…</p></section>;
  if(data.record.record_type==="customer_complaint")return <section className="customer-card"><div className="section-kicker">COMPLAINT RECEIPT</div><h2>{data.record.title}</h2><p>Submitted to the LabelLens inspector feed. No government complaint has been filed by this action.</p><dl className="complaint-details">{Object.entries(data.record.metadata).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{String(value)}</dd></div>)}</dl><p className="font-mono text-xs">ID / {data.record.id}</p></section>;
  return <EvidenceResults key={id} detail={data} onComplaint={onComplaint} onSaved={()=>setRevision(v=>v+1)}/>;
}

function EvidenceResults({detail,onComplaint,onSaved}:{detail:Detail;onComplaint:(seed:ComplaintSeed)=>void;onSaved:()=>void}) {
  const parsed=readEvidence(detail.fields,detail.record.title??"");
  // Server snapshots are the authority until the user starts a local edit.
  const [draft,setDraft]=useState<LabelEvidence|null>(null);const [confirmation,setConfirmation]=useState<boolean|null>(null);
  const baseVersion=useRef<number>();
  const [busy,setBusy]=useState(false);const [message,setMessage]=useState("");const [saveError,setSaveError]=useState("");
  const evidence=draft??parsed.evidence;const confirmed=confirmation??detail.record.metadata.review_confirmed===true;
  const analysis=!draft?detail.record.metadata.label_analysis as LabelAnalysis|undefined:undefined;
  const ready=["needs_review","reviewed"].includes(detail.record.status);
  const change=(key:keyof LabelEvidence,value:string)=>{baseVersion.current??=Number(detail.record.metadata.review_version??0);setDraft({...evidence,[key]:value});setConfirmation(false);setMessage("");};
  async function save() {
    setBusy(true);setSaveError("");
    try{const result=await postJson<{warning?:string}>("/api/customer/review",{scanId:detail.record.id,values:evidence,confirmed,expectedVersion:baseVersion.current??Number(detail.record.metadata.review_version??0)});if(!result.warning){setDraft(null);baseVersion.current=undefined;}setConfirmation(null);setMessage(result.warning??"Review saved. Your other signed-in devices will receive the update.");onSaved();}
    catch(e){setSaveError((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="customer-results" id="scan-result"><div className="result-header"><div><span className="section-kicker">YOUR INSPECTION / <span className="font-mono">{detail.record.id.slice(0,8).toUpperCase()}</span></span><h2>{evidence.productName||"Product label"}</h2><p className="font-mono text-xs text-muted">{detail.record.scan_state||"Location not recorded"} · {detail.record.status.replaceAll("_"," ")}</p></div><button className="secondary report-button" onClick={()=>onComplaint({scanId:detail.record.id,state:detail.record.scan_state??undefined,evidence})}>Report Product / File Complaint ↗</button></div>
    <div className="customer-card evidence-card"><div className="row"><h3>Check the source before the score.</h3><span className={`badge ${detail.record.status}`}>{detail.record.status}</span></div><div className="source-photos">{detail.photos.map(photo=>photo.url&&<figure key={photo.id}><a href={photo.url} target="_blank" rel="noreferrer"><img src={photo.url} alt={`${photo.panel} label source`} loading="lazy"/></a><figcaption>{photo.panel}</figcaption></figure>)}</div>
      {!detail.fields.length&&<p role="status" className="muted">{detail.record.status==="failed"?"OCR could not complete. Retry from the uploader or recapture a clearer image.":"Waiting for uploaded photos and OCR. Results will update automatically."}</p>}
      <details open={ready}><summary>Review extracted declarations & nutrition</summary><p className="muted">Values are tentative. Correct errors against the photograph and confirm the nutrition basis. Blank means unknown; it does not mean zero.</p><fieldset disabled={!ready||busy}><div className="customer-form-grid review-grid">{EDITABLE.map(field=><label key={field.key}>{field.label}<input value={evidence[field.key]??""} maxLength={4000} className="font-mono" placeholder={field.placeholder??"Not detected"} onChange={e=>change(field.key,e.target.value)}/></label>)}<label>Nutrition values are per<select value={evidence.basis} onChange={e=>change("basis",e.target.value)}><option value="unknown">Not confirmed</option><option value="100g">100 g</option><option value="100ml">100 ml</option><option value="serving">Serving (enter its size)</option></select></label></div><label>Ingredients<textarea rows={4} maxLength={4000} value={evidence.ingredients} onChange={e=>change("ingredients",e.target.value)}/></label><label className="checkbox-label"><input type="checkbox" checked={confirmed} onChange={e=>{baseVersion.current??=Number(detail.record.metadata.review_version??0);setConfirmation(e.target.checked);}}/>I checked these declarations against the original label. Missing declarations are genuinely absent on the panels inspected.</label><button onClick={save} type="button">{busy?"Saving review…":"Save reviewed values"}</button></fieldset></details>{message&&<p role="status" className="muted">{message}</p>}{saveError&&<p className="error" role="alert">{saveError}</p>}
    </div><RecordActions id={detail.record.id} title={detail.record.title??""} version={detail.record.metadata.record_version as string|undefined} onSaved={onSaved}/><div className="analysis-grid"><MetrologyAuditCard evidence={evidence} confirmed={confirmed} rawText={parsed.text} analysis={analysis}/><NutritionHealthCard evidence={evidence} analysis={analysis}/></div><LabelTools evidence={evidence} scanId={detail.record.id}/><AuthenticityCard evidence={evidence} state={detail.record.scan_state??""}/>
  </section>;
}

export default function CustomerWorkspace({userId,initialRecords,setupError}:{userId:string;initialRecords:CustomerRecord[];setupError?:string}) {
  const [historyQuery,setHistoryQuery]=useState("");const [historyType,setHistoryType]=useState("all");
  const [selected,setSelected]=useState<string|null>(null);const [complaint,setComplaint]=useState<ComplaintSeed|null>(null);
  const load=useCallback(()=>jsonRequest<CustomerRecord[]>("/api/customer/records"),[]);
  const {data:records,error}=useSyncedQuery(userId,initialRecords,load);
  return <main className="workspace-main customer-workspace"><div className="workspace-heading"><div><p className="eyebrow">CUSTOMER WORKSPACE / LABEL VERIFICATION</p><h1>Know what’s<br className="mobile-break"/> on the label.</h1><p className="lede">Capture the evidence. Understand the fine print. Raise a concern when something doesn’t add up.</p></div><button className="secondary report-button" onClick={()=>setComplaint({})}>File a Complaint ↗</button></div>
    <div className="customer-workflow"><span><b>01</b> CAPTURE</span><span><b>02</b> REVIEW</span><span><b>03</b> VERIFY</span><span><b>04</b> REPORT</span></div>{setupError&&<p className="error" role="alert">{setupError}</p>}
    <ScanUploader userId={userId} onRecord={setSelected}/>{selected&&<ScanResults key={selected} id={selected} userId={userId} onComplaint={setComplaint}/>}
    <section className="inspection-register customer-history" id="history"><div className="register-heading"><div><span className="section-kicker">YOUR ACCOUNT / LIVE HISTORY</span><h2>My Recent Scans & Submitted Complaints</h2></div><span className="font-mono text-xs text-muted">{records.length} RECORDS</span></div>{error&&<p className="error" role="status">{error}</p>}{!records.length&&<div className="empty-register"><h3>Your evidence trail starts here.</h3><p>New scans and submitted complaints will appear automatically on your signed-in devices.</p></div>}<div className="customer-form-grid"><label>Search history<input value={historyQuery} onChange={e=>setHistoryQuery(e.target.value)} placeholder="Product or state"/></label><label>Record type<select value={historyType} onChange={e=>setHistoryType(e.target.value)}><option value="all">All records</option><option value="customer_scan">Scans</option><option value="customer_complaint">Complaints</option></select></label></div><ul className="customer-history-list">{records.filter(r=>(historyType==="all"||(r.record_type??"customer_scan")===historyType)&&`${r.title} ${r.scan_state}`.toLowerCase().includes(historyQuery.toLowerCase())).map(record=><li key={record.id}><button className={selected===record.id?"history-record selected":"history-record"} onClick={()=>setSelected(record.id)} aria-pressed={selected===record.id}><span className="history-icon" aria-hidden="true">{record.record_type==="customer_complaint"?"!":"⌗"}</span><span className="history-title"><strong>{record.title||"Untitled label"}</strong><small>{record.record_type==="customer_complaint"?"COMPLAINT SUBMITTED":"LABEL SCAN"} · {record.scan_state||"STATE NOT RECORDED"}<br/><time dateTime={record.created_at}>{new Date(record.created_at).toLocaleString("en-IN")}</time></small></span><span className={`badge ${record.status}`}>{record.status.replaceAll("_"," ")}</span><span aria-hidden="true">↗</span></button></li>)}</ul></section>
    {complaint&&<ComplaintModal seed={complaint} onClose={()=>setComplaint(null)} onSubmitted={setSelected}/>}
  </main>;
}
