"use client";
import { useEffect,useState } from "react";
import { scanListKey } from "@/lib/localScanCache";
import { jsonRequest } from "./api";
export default function RecordActions({id,title,version,onSaved}:{id:string;title:string;version?:string;onSaved:()=>void}){
  const [name,setName]=useState(title),[currentVersion,setVersion]=useState(version),[archived,setArchived]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
  useEffect(()=>{if(name===title)setVersion(version);},[version,title]);
  async function save(patch:{title?:string;archived?:boolean}){setBusy(true);try{const result=await jsonRequest<{updated_at:string;archived:boolean}>(`/api/customer/records/${id}`,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({...patch,expectedVersion:currentVersion})});setVersion(result.updated_at);setArchived(result.archived);if(result.archived){try{const key=scanListKey();const list=JSON.parse(localStorage.getItem(key)??"[]");localStorage.setItem(key,JSON.stringify(list.filter((item:{id:string})=>item.id!==id)));}catch{}}setMessage(result.archived?"Archived. Source evidence is retained; you can undo this action.":"Record saved.");if(patch.title)onSaved();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}}
  return <details className="customer-card"><summary>Rename or archive this record</summary><label>Record title<input value={name} maxLength={120} disabled={busy||archived} onChange={e=>setName(e.target.value)}/></label><div className="row"><button type="button" disabled={busy||archived||!name.trim()} onClick={()=>void save({title:name})}>Save title</button><button type="button" className="secondary" disabled={busy} onClick={()=>void save({archived:!archived})}>{archived?"Undo archive":"Archive record"}</button></div>{message&&<p role="status">{message}</p>}</details>;
}
