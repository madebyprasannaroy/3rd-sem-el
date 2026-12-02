"use client";
import { useRef,useState } from "react";
import { EMPTY_MASTER,type MasterProduct,type MasterSpecs } from "@/core/manufacturer";
import StateSelector from "./StateSelector";
import MetrologyAuditCard from "@/components/customer/MetrologyAuditCard";
import type { LabelEvidence } from "@/core/customer/types";
import { readEvidence } from "@/core/customer/evidence";
import type { Field } from "@/repositories/scans";
import { ALLOWED_MIME,MAX_UPLOAD_BYTES } from "@/core/uploadValidation";
import { jsonRequest,postJson,requestId } from "@/components/customer/api";
const FIELDS:{key:"product_name"|"brand"|"sku"|"fssai"|"net_quantity"|"mrp"|"batch_prefix"|"batch_format";label:string;hint:string}[]=[
  {key:"product_name",label:"Product Name",hint:"Canonical name printed on pack"},{key:"brand",label:"Brand",hint:"Registered brand / trade name"},
  {key:"sku",label:"SKU / Product Code",hint:"e.g. LL-MILLET-100"},{key:"fssai",label:"Authorized FSSAI Licence Number",hint:"14 digits"},
  {key:"net_quantity",label:"Declared Net Quantity / Weight",hint:"e.g. 100 g or 1 L"},{key:"mrp",label:"Official MRP (INR)",hint:"e.g. 40.00"},
  {key:"batch_prefix",label:"Batch Prefix",hint:"e.g. BATCH-KA-"},{key:"batch_format",label:"Batch Format",hint:"e.g. BATCH-KA-{NNN}"},
];
export default function ReferenceProductForm({existing,onSaved,onCancel}:{existing?:MasterProduct;onSaved:(id:string)=>void;onCancel:()=>void}){
  const [specs,setSpecs]=useState<MasterSpecs>({...EMPTY_MASTER,...existing?.metadata});
  const [file,setFile]=useState<File>();const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
  const [preflight,setPreflight]=useState<{evidence:LabelEvidence;text:string}>();
  const operation=useRef<{request:string;id?:string;asset?:string}>();
  const choose=(selected?:File)=>{if(!selected)return;if(!(ALLOWED_MIME as readonly string[]).includes(selected.type)||selected.size>MAX_UPLOAD_BYTES||!selected.size){setError("Use JPEG, PNG or WebP up to 8 MB. Convert HEIC to JPEG first.");return;}setFile(selected);operation.current=undefined;setSpecs(current=>({...current,master_asset_id:"",manufacturer_confirmed:false}));setError("");};
  async function readLabel(){
    if(!file||busy)return;setBusy(true);setError("");
    try{
      const attempt=operation.current??{request:requestId(),id:existing?.metadata.source_scan_id};operation.current=attempt;
      if(!attempt.id){setMessage("Creating your master draft…");attempt.id=(await postJson<{id:string}>("/api/manufacturer/drafts",{title:specs.product_name,requestId:attempt.request})).id;}
      if(!attempt.asset){setMessage("Cleaning and storing the master label…");const form=new FormData();form.set("file",file);form.set("panel","front");attempt.asset=(await jsonRequest<{id:string}>(`/api/scans/${attempt.id}/images`,{method:"POST",body:form})).id;}
      setSpecs(current=>({...current,master_asset_id:attempt.asset!,manufacturer_confirmed:false}));
      setMessage("Reading the official label with Gemini Vision. Keep this page open…");
      await jsonRequest(`/api/scans/${attempt.id}/extract`,{method:"POST"});
      const detail=await jsonRequest<{fields:(Field&{source_asset_id:string|null})[]}>(`/api/manufacturer/catalog?id=${attempt.id}`);
      const parsed=readEvidence(detail.fields.filter(field=>field.source_asset_id===attempt.asset));
      setPreflight(parsed);
      const e=parsed.evidence;const sequence=e.batch.match(/^(.*?)(\d+)$/);
      const sku=parsed.text.match(/\b(?:SKU|Product\s*Code)\s*[:#-]\s*([A-Za-z0-9/-]+)/i)?.[1]??"";
      const proposed:Partial<MasterSpecs>={product_name:e.productName,brand:e.brand,sku,fssai:e.fssai,net_quantity:e.netQuantity,mrp:e.mrp.replace(/[^\d.]/g,""),batch_prefix:sequence?.[1]??"",batch_format:sequence?`${sequence[1]}{${"N".repeat(sequence[2].length)}}`:""};
      setSpecs(current=>({...current,...Object.fromEntries(Object.entries(proposed).filter(([,value])=>Boolean(value))),master_asset_id:attempt.asset!,manufacturer_confirmed:false}));
      setMessage("OCR populated readable values. Review every specification and correct any errors before publishing.");
    }catch(e){setError(`${(e as Error).message}${operation.current?.asset?" The source image is saved; complete the fields manually or retry OCR.":" Retry to reuse this draft."}`);}
    finally{setBusy(false);}
  }
  async function publish(event:React.FormEvent){
    event.preventDefault();const id=operation.current?.id??existing?.metadata.source_scan_id;
    if(!id||!specs.master_asset_id){setError("Upload and read the master image first. If OCR fails after upload, manual entry is available.");return;}
    setBusy(true);setError("");
    try{const result=await postJson<{id:string}>("/api/manufacturer/catalog",{scanId:id,...(existing?{templateId:existing.id}:{}),...Object.fromEntries(FIELDS.map(field=>[field.key,specs[field.key]])),authorized_states:specs.authorized_states,master_asset_id:specs.master_asset_id,manufacturer_confirmed:specs.manufacturer_confirmed});setMessage("Master reference published. Register its exact production batches next.");onSaved(result.id);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="customer-card master-form" id="master-reference"><div className="row"><div><span className="section-kicker">01 / CANONICAL PRODUCT EVIDENCE</span><h2>{existing?"Edit master specifications":"Register an original master label"}</h2></div><button type="button" className="secondary" disabled={busy} onClick={onCancel}>{existing?"New master":"Reset form"}</button></div><p className="muted">Upload the label your organization authorizes. OCR assists entry; your confirmation records a manufacturer declaration, not independent licence or product authentication.</p>

    <div className="master-image-upload" onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();if(!busy)choose(event.dataTransfer.files[0]);}}><div><span className="capture-index">MASTER LABEL / SOURCE ASSET</span><p>{file?.name??(specs.master_asset_id?"A saved master image is attached.":"Drop the original label image or choose a file.")}</p><label className="file-button">Choose master image<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e=>choose(e.target.files?.[0])}/></label></div>{existing?.thumbnail&&<a href={existing.thumbnail} target="_blank" rel="noreferrer"><img src={existing.thumbnail} alt="Current master label"/></a>}<button type="button" disabled={!file||busy} onClick={readLabel}>{busy?"Working…":"Read label with OCR ↗"}</button></div>
    {preflight&&<details open><summary>Draft label preflight / declaration blockers</summary><MetrologyAuditCard evidence={preflight.evidence} confirmed={false} rawText={preflight.text}/></details>}
    <form onSubmit={publish}><fieldset disabled={busy}><div className="customer-form-grid">{FIELDS.map(field=><label key={field.key}>{field.label}<input required maxLength={field.key==="sku"?80:120} value={specs[field.key]} className={["fssai","net_quantity","mrp","sku","batch_prefix","batch_format"].includes(field.key)?"font-mono":""} inputMode={field.key==="fssai"?"numeric":field.key==="mrp"?"decimal":undefined} placeholder={field.hint} onChange={e=>setSpecs(current=>({...current,[field.key]:e.target.value,manufacturer_confirmed:false}))}/></label>)}</div><p className="muted">Use {'{NNN}'} for exactly three numeric suffix digits. For example, BATCH-KA-{'{NNN}'} accepts BATCH-KA-101. Exact registered batches, not this prefix alone, authorize customer checks.</p><StateSelector label="Default reference states / regions" value={specs.authorized_states} onChange={states=>setSpecs(current=>({...current,authorized_states:states,manufacturer_confirmed:false}))}/><p className="muted">Exact batch destinations take precedence over reference defaults.</p><label className="checkbox-label"><input type="checkbox" required checked={specs.manufacturer_confirmed} onChange={e=>setSpecs(current=>({...current,manufacturer_confirmed:e.target.checked}))}/>I have checked the source image and confirm these are the specifications authorized by my organization.</label><button disabled={busy||!specs.master_asset_id} type="submit">Publish master reference ↗</button>{specs.master_asset_id&&<span className="asset-receipt font-mono">ASSET / {specs.master_asset_id.slice(0,8)}</span>}</fieldset></form>{message&&<p role="status" className="muted">{message}</p>}{error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
