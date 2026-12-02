"use client";
import { useState } from "react";
import type { LabelEvidence } from "@/core/customer/types";
import { jsonRequest } from "@/components/customer/api";
import MetrologyAuditCard from "@/components/customer/MetrologyAuditCard";
import NutritionHealthCard from "@/components/customer/NutritionHealthCard";
export default function ScanAudit({id}:{id:string}){
  const [data,setData]=useState<{evidence:LabelEvidence;text:string;confirmed:boolean}>(),[error,setError]=useState(""),[busy,setBusy]=useState(false),[open,setOpen]=useState(false);
  async function load(){setOpen(true);setBusy(true);setError("");try{setData(await jsonRequest(`/api/inspector/scan-audit?id=${encodeURIComponent(id)}`));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <div><button className="secondary" disabled={busy} onClick={()=>open?setOpen(false):void load()}>{busy?"Loading evidence…":open?"Close scan audit":"Inspect declarations & nutrition ↗"}</button>{open&&<div>{error&&<p className="error" role="alert">{error}</p>}{data&&<><MetrologyAuditCard evidence={data.evidence} confirmed={data.confirmed} rawText={data.text}/><NutritionHealthCard evidence={data.evidence}/></>}</div>}</div>;
}
