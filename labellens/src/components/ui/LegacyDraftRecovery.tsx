"use client";
import { useEffect,useState } from "react";
import { listOfflineInspections,updateOfflineInspection,getOfflineInspection } from "@/lib/offline/offlineInspectionStore";
import { recoverUnassignedPhotos,safeSaveScan } from "@/lib/scanStorage";
/** Older device drafts remain recoverable but are never silently assigned. */
export default function LegacyDraftRecovery({userId}:{userId:string}){
  const [items,setItems]=useState<{id:string;title:string;kind:"scan"|"offline"}[]>([]),[message,setMessage]=useState("");
  useEffect(()=>{let active=true;const found:{id:string;title:string;kind:"scan"|"offline"}[]=[];
    try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(!key?.startsWith("labellens_scan_")||key==="labellens_scan_list")continue;try{const scan=JSON.parse(localStorage.getItem(key)??"{}");if(scan.id&&!scan.ownerId)found.push({id:scan.id,title:scan.title||"Legacy device scan",kind:"scan"});}catch{}}}catch{}
    void listOfflineInspections().then(rows=>{if(active)setItems([...found,...rows.filter(r=>!r.ownerId&&!found.some(f=>f.id===r.id)).map(r=>({id:r.id,title:r.title,kind:"offline" as const}))]);});return()=>{active=false;};
  },[userId]);
  if(!items.length)return null;
  async function recover(item:typeof items[number]){try{if(item.kind==="offline")await updateOfflineInspection(item.id,{ownerId:userId});else{const scan=JSON.parse(localStorage.getItem(`labellens_scan_${item.id}`)??"{}");const photos=await recoverUnassignedPhotos(item.id,userId);await safeSaveScan(item.id,{...scan,ownerId:userId},photos??scan.photos);localStorage.removeItem(`labellens_scan_${item.id}`);const offline=await getOfflineInspection(item.id);if(offline&&!offline.ownerId)await updateOfflineInspection(item.id,{ownerId:userId});}setItems(prev=>prev.filter(r=>r.id!==item.id));setMessage("Recovered for this account. Reload the workspace to open the record.");}catch{setMessage("Could not recover this draft. Your original device data is retained.");}}
  return <details className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm"><summary className="font-semibold">Recover older device drafts ({items.length})</summary><p className="my-3">These older drafts have no account marker. Recover only records that belong to the current account.</p>{items.map(item=><div className="flex flex-wrap justify-between gap-3 py-2" key={item.id}><span>{item.title}</span><button className="rounded-lg border bg-white px-3 py-1" onClick={()=>void recover(item)}>Recover for my account</button></div>)}{message&&<p role="status">{message}</p>}</details>;
}
