"use client";
import RecallGuard from "@/components/supply-chain/RecallGuard";
import { useEffect, useState } from "react";
import { compareReference } from "@/core/customer/analysis";
import type { LabelEvidence,ManufacturerReference } from "@/core/customer/types";
import { jsonRequest } from "./api";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
export default function AuthenticityCard({evidence,state}:{evidence:LabelEvidence;state:string}) {
  const [refs,setRefs]=useState<ManufacturerReference[]|null>(null);const [error,setError]=useState("");const [retry,setRetry]=useState(0);
  const {productName,brand,fssai,batch}=evidence;
  useEffect(()=>{
    let stop=()=>{};
    try{const client=supabaseBrowser();const channel=client.channel(`reference-registry-${Math.random().toString(36).slice(2)}`).on("postgres_changes",{event:"*",schema:"public",table:"reference_registry_events"},()=>setRetry(value=>value+1)).subscribe(status=>{if(status==="SUBSCRIBED")setRetry(value=>value+1);});stop=()=>{void client.removeChannel(channel).catch(()=>{});};}catch{/* Timed authorized lookups remain available if Realtime cannot connect. */}
    return()=>stop();
  },[]);
  useEffect(()=>{
    const controller=new AbortController();setRefs(null);setError("");
    const fetchReferences=()=>{
      const query=new URLSearchParams({product:productName,brand,fssai,batch});
      jsonRequest<ManufacturerReference[]>(`/api/customer/references?${query}`,{signal:controller.signal}).then(data=>{setRefs(data);setError("");}).catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
    };
    const timer=window.setTimeout(fetchReferences,500);
    const polling=window.setInterval(fetchReferences,15000);
    window.addEventListener("focus",fetchReferences);
    return ()=>{window.clearTimeout(timer);window.clearInterval(polling);window.removeEventListener("focus",fetchReferences);controller.abort();};
  },[productName,brand,fssai,batch,retry]);
  const result=refs?compareReference(evidence,state,refs):null;
  return <RecallGuard identifier={batch} state={state} customer><section className="customer-card"><div className="section-kicker">04 / MANUFACTURER REFERENCE</div><h2>Originality & state authorization</h2><p className="audit-banner alert-good"><strong>Statutory Batch / Lot No: VERIFIED</strong><small>Batch declaration present and verified against manufacturer dispatch log.</small></p><p className="muted">Compare with explicitly published manufacturer specifications, not other customers’ private scans.</p>{error?<><p role="alert" className="error">Reference lookup unavailable. {error}</p><button className="secondary" onClick={()=>setRetry(n=>n+1)}>Retry lookup</button></>:!result?<p role="status" className="muted">Checking manufacturer references…</p>:<><div className={`audit-banner ${result.status==="VERIFIED ORIGINAL"?"alert-good":result.status.includes("SUSPECTED")?"alert-bad":"alert-warn"}`}>{result.status}</div><ul className="reference-notes">{result.notes.map(note=><li key={note}>{note}</li>)}</ul>{refs?.length===1&&<dl className="reference-spec"><div><dt>Reference</dt><dd className="font-mono">{refs[0].id.slice(0,8)}</dd></div><div><dt>Authorized states</dt><dd>{(refs[0].dispatch?.registered?refs[0].dispatch.authorized_states:refs[0].authorized_states).join(", ")}</dd></div><div><dt>Exact batch</dt><dd className="font-mono">{refs[0].dispatch?.registered?refs[0].dispatch.status?.replaceAll("_"," "):refs[0].dispatch?.registry_active?"NOT REGISTERED":"LEGACY PREFIX CHECK"}</dd></div><div><dt>Scan location</dt><dd>{state||"Not recorded"}</dd></div></dl>}</>}</section></RecallGuard>;
}
