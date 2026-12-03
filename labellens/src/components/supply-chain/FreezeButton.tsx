"use client";
import { useState } from "react";
import type { ChainId } from "@/lib/supplyChain";
import { jsonRequest } from "@/components/customer/api";
export default function FreezeButton({entry,available,onChanged,inspector=false}:{entry:ChainId;available:boolean;onChanged:()=>void;inspector?:boolean}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [reason,setReason]=useState(entry.freezeReason||"ID frozen pending supply-chain and origin investigation.");
  async function toggle(seized?:boolean){
    setBusy(true);setError("");
    const frozen=seized!==undefined?true:!entry.frozen;
    try{await jsonRequest(entry.demoRunId?`/api/supply-chain?runId=${entry.demoRunId}`:"/api/supply-chain",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:entry.id,expectedVersion:entry.version,frozen,
      reason:frozen?reason:"Released after registry review.",...(seized!==undefined?{seized}:{})})});onChanged();}
    catch(e){setError((e as Error).message);onChanged();}finally{setBusy(false);}
  }
  return <div className="chain-actions"><button type="button" disabled={busy||!available||entry.seized} onClick={()=>void toggle()}>{busy?"Saving…":entry.frozen?"Unfreeze":"Freeze / Recall ID"}</button>
    {!entry.frozen&&<details><summary>Freeze reason</summary><label>Reason<input aria-label={`Freeze reason for ${entry.identifier}`} value={reason} onChange={e=>setReason(e.target.value)} minLength={5} maxLength={500}/></label></details>}
    {inspector&&<button type="button" disabled={busy||!available} onClick={()=>void toggle(!entry.seized)}>{entry.seized?"Release seizure":"Record seizure"}</button>}
    {error&&<p role="alert" className="chain-error">{error}</p>}</div>;
}
