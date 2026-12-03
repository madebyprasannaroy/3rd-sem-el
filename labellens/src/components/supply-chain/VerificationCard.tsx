"use client";
import { useState } from "react";
import { FROZEN_WARNING, verificationStatus, type ChainId, type ChainScan } from "@/lib/supplyChain";
import { jsonRequest, postJson, requestId as newRequestId } from "@/components/customer/api";
import RouteTimeline from "./RouteTimeline";
export default function VerificationCard({entry,scan,available,verified=false,customer=false}:{entry:ChainId;scan?:ChainScan;available:boolean;verified?:boolean;customer?:boolean}){
  const [busy,setBusy]=useState(false),[receipt,setReceipt]=useState(""),[error,setError]=useState("");
  const [requestId]=useState(()=>newRequestId());
  async function report(){if(!scan)return;setBusy(true);setError("");try{
    if(entry.demoRunId){
      const result=await jsonRequest<{id:string}>("/api/demo/session",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({runId:entry.demoRunId,id:entry.id,requestId,state:scan.state,city:scan.city})});
      setReceipt(result.id);return;
    }
    const result=await postJson<{id:string}>("/api/customer/complaints",{productName:entry.productName,brand:entry.isDemo?"LabelLens demo":"Registered manufacturer",
      batch:entry.identifier,state:scan.state,city:scan.city,category:"Suspected Counterfeit / Fake",requestId,
      description:`${entry.isDemo?"SIMULATED FIELD REPORT. ":""}Store selling frozen stock: ${entry.identifier}. Observed in ${scan.city}, ${scan.state}. Freeze reason: ${entry.freezeReason}. Origin: ${entry.originPlant}. Distributor: ${entry.distributorName}. Follow up to identify the store and preserve purchase evidence.`});setReceipt(result.id);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <article className="chain-verification" aria-label={`Verification for ${entry.identifier}`}>
    <h3>{entry.identifier} · {entry.productName}</h3>
    {entry.frozen?<div className="chain-frozen" role="alert"><strong>{FROZEN_WARNING}</strong><p>Freeze reason: {entry.freezeReason}</p><p>Manufacturer origin: {entry.originPlant}</p>
        {customer&&scan&&<button type="button" disabled={busy||Boolean(receipt)||!available} onClick={()=>void report()}>{busy?"Submitting…":receipt?"Complaint submitted":"Report Store Selling Frozen Stock"}</button>}</div>:
      !available?<p className="chain-alert" role="alert">Live recall status unavailable. Reconnect before purchasing or verifying this ID.</p>:
      verified&&scan?<p className={verificationStatus(entry,scan).startsWith("REGISTERED")?"chain-success":"chain-alert"}>{verificationStatus(entry,scan)}</p>:
      <p className="chain-muted">Submit a scan to verify this ID against its current route and recall status.</p>}
    {entry.seized&&<p className="chain-frozen">SEIZED — enforcement hold recorded</p>}
    {entry.frozen&&!available&&<p className="chain-alert">Last known regulator hold. Live updates are unavailable.</p>}
    {receipt&&<p role="status">Complaint reference: {receipt}</p>}{error&&<p role="alert" className="chain-error">{error}</p>}
    <RouteTimeline entry={entry} scan={scan}/>
  </article>;
}
