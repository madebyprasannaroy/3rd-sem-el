"use client";
import { useCallback,useEffect,useState } from "react";
import type { ManufacturerSnapshot,MasterProduct,BatchDispatch } from "@/core/manufacturer";
import { useSyncedQuery } from "@/components/useSyncedQuery";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { jsonRequest,postJson } from "@/components/customer/api";
import ReferenceProductForm from "./ReferenceProductForm";
import BatchDispatchManager from "./BatchDispatchManager";
import ManufacturerLedger from "./ManufacturerLedger";
import ManufacturerAlertBanner from "./ManufacturerAlertBanner";
export default function ManufacturerTerminal({userId,initial,setupError}:{userId:string;initial:ManufacturerSnapshot;setupError?:string}){
  const [revision,setRevision]=useState(0),[formVersion,setFormVersion]=useState(0);
  const [master,setMaster]=useState<MasterProduct>(),[productId,setProductId]=useState<string>(),[batch,setBatch]=useState<BatchDispatch>();
  const [notice,setNotice]=useState("");
  const load=useCallback(()=>jsonRequest<ManufacturerSnapshot>(`/api/manufacturer/catalog?revision=${revision}`),[revision]);
  const {data,error}=useSyncedQuery(userId,initial,load);
  useEffect(()=>{
    const client=supabaseBrowser();let timer:number|undefined;
    const invalidate=()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>setRevision(value=>value+1),100);};
    const channel=client.channel(`manufacturer-terminal-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes",{event:"*",schema:"public",table:"manufacturer_batches",filter:`manufacturer_id=eq.${userId}`},invalidate)
      .on("postgres_changes",{event:"*",schema:"public",table:"manufacturer_field_events",filter:`manufacturer_id=eq.${userId}`},invalidate)
      .subscribe(status=>{if(status==="SUBSCRIBED")invalidate();});
    return()=>{window.clearTimeout(timer);void client.removeChannel(channel).catch(()=>{});};
  },[userId]);
  const refresh=()=>setRevision(value=>value+1);
  const focusSection=(id:string)=>window.setTimeout(()=>document.getElementById(id)?.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"}),0);
  return <main className="workspace-main manufacturer-workspace"><div className="workspace-heading"><div><p className="eyebrow">MANUFACTURER TERMINAL / PRODUCT PROVENANCE</p><h1>Originals, on record.<br/>Every batch, in view.</h1><p className="lede">Publish the master. Register its destinations. Watch for the exceptions in the field.</p></div><a className="btn" href="#master-reference">Register a master ↗</a></div>
    {(setupError||error)&&<p className="error" role="status">{error??setupError}</p>}{notice&&<p className="terminal-notice" role="status">{notice}</p>}
    <section className="metrics-grid" aria-label="Manufacturer operations snapshot"><div><span className="eyebrow">PUBLISHED MASTERS</span><strong>{String(data.products.length).padStart(2,"0")}</strong><small>Up to 200 recent references</small></div><div><span className="eyebrow">LOADED BATCH DISPATCHES</span><strong>{String(data.batches.length).padStart(2,"0")}</strong><small>Up to 1,000 recent registry entries</small></div><div><span className="eyebrow">RECENT FIELD EXCEPTIONS</span><strong className={data.events.some(event=>!["MATCH","REVIEW_REQUIRED"].includes(event.alert_type))?"text-violation":""}>{String(data.events.filter(event=>!["MATCH","REVIEW_REQUIRED"].includes(event.alert_type)).length).padStart(2,"0")}</strong><small>Among the newest 200 matched records</small></div></section>
    <ManufacturerAlertBanner events={data.events}/>
    <ManufacturerLedger products={data.products} batches={data.batches} onEditMaster={product=>{setMaster(product);setFormVersion(value=>value+1);focusSection("master-reference");}} onDispatch={id=>{setBatch(undefined);setProductId(id);focusSection("batch-dispatch");}} onEditBatch={entry=>{setBatch(entry);setProductId(entry.product_id);focusSection("batch-dispatch");}}/>
    <ReferenceProductForm key={`${master?.id??"new"}-${formVersion}`} existing={master} onSaved={id=>{refresh();setProductId(id);setMaster(undefined);setFormVersion(value=>value+1);setNotice("Master published. Register the exact batches below to authorize customer state checks.");focusSection("batch-dispatch");}} onCancel={()=>{setMaster(undefined);setFormVersion(value=>value+1);}}/>
    <BatchDispatchManager key={batch?.id??productId??"new-dispatch"} products={data.products} selectedProduct={productId} existing={batch} onSaved={refresh} onCancel={()=>{setBatch(undefined);setProductId(undefined);}}/>
    <p className="workspace-footnote">Manufacturer declarations and matched label evidence support investigation; they do not independently prove physical authenticity.</p>
  </main>;
}
