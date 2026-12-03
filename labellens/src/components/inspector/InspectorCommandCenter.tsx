"use client";
import { useEffect,useState } from "react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import type { ComplaintProduct,InspectorSnapshot } from "@/core/inspector";
import { jsonRequest,postJson } from "@/components/customer/api";

import InspectorKpiHeader from "./InspectorKpiHeader";
import IndiaComplaintMap from "./IndiaComplaintMap";
import ProductComplaintDrawer from "./ProductComplaintDrawer";
import LiveSurveillanceFeed from "./LiveSurveillanceFeed";
import LiveFieldComplaints from "./LiveFieldComplaints";
export default function InspectorCommandCenter({initial,setupError}:{initial:InspectorSnapshot;setupError?:string}){
  const [data,setData]=useState(initial),[state,setState]=useState(""),[includeDemo]=useState(false),[selected,setSelected]=useState<ComplaintProduct|null>(null);
  const [error,setError]=useState(setupError??""),[revision,setRevision]=useState(0),[notice,setNotice]=useState("");
  useEffect(()=>{
    let active=true,running=false,pending=false;let debounce:number|undefined;const controller=new AbortController();
    const load=async()=>{if(running){pending=true;return;}running=true;do{pending=false;try{if(!navigator.onLine)throw new Error("Offline. Showing the last command snapshot; retrying automatically.");const result=await jsonRequest<InspectorSnapshot>(`/api/inspector/snapshot?includeDemo=${includeDemo}`,{signal:controller.signal});if(active){setData(result);setError("");}}catch(e){if(active&&!controller.signal.aborted)setError((e as Error).message);} }while(pending&&active);running=false;};
    const invalidate=()=>{window.clearTimeout(debounce);debounce=window.setTimeout(()=>{void load();},100);};
    const wake=()=>{void load();};const offline=()=>setError("Offline. Last loaded surveillance remains visible; actions require connectivity.");
    let stop=()=>{};let stopAuth=()=>{};
    try{const client=supabaseBrowser();const channel=client.channel(`inspector-command-${Math.random().toString(36).slice(2)}`).on("postgres_changes",{event:"*",schema:"public",table:"inspector_dataset_version"},invalidate).on("postgres_changes",{event:"*",schema:"public",table:"inspector_cases"},invalidate).subscribe(status=>{if(status==="SUBSCRIBED")invalidate();else if(active&&(status==="CHANNEL_ERROR"||status==="TIMED_OUT"))setError("Live surveillance interrupted. Automatic recovery snapshots continue.");});const {data:auth}=client.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT")window.location.replace("/login");});stopAuth=()=>auth.subscription.unsubscribe();stop=()=>{void client.removeChannel(channel).catch(()=>{});};}catch{setError("Unable to connect the inspector data client. Check project configuration.");}
    window.addEventListener("online",wake);window.addEventListener("offline",offline);window.addEventListener("focus",wake);const timer=window.setInterval(wake,15000);void load();
    return()=>{active=false;controller.abort();stop();stopAuth();window.clearTimeout(debounce);window.clearInterval(timer);window.removeEventListener("online",wake);window.removeEventListener("offline",offline);window.removeEventListener("focus",wake);};
  },[includeDemo,revision]);
  const products=state?data.states.find(item=>item.state===state)?.products??[]:data.products;
  const open=(key:string)=>{const product=data.products.find(item=>item.key===key)??data.states.flatMap(item=>item.products).find(item=>item.key===key);if(product){setSelected(product);return;}const item=data.feed.find(record=>record.product_key===key&&record.kind==="COMPLAINT");if(item)setSelected({key,name:item.product_name,brand:item.brand,total:0,active:0,states:[item.scan_state],top_issue:"",is_demo:item.is_demo});else setNotice("No complaint for this product is present in the loaded activity. A matched scan signal does not create a customer complaint.");};
  return <main className="workspace-main inspector-workspace"><div className="workspace-heading"><div><p className="eyebrow">INSPECTOR COMMAND / REGULATORY & COUNTERFEIT SURVEILLANCE</p><h1>Inspector Compliance &amp; Enforcement Console</h1></div></div>{error&&<p className="error command-error" role="status">{error}</p>}{notice&&<p className="terminal-notice" role="status">{notice}</p>}<InspectorKpiHeader kpis={data.kpis} includeDemo={includeDemo}/>
    <div className="inspector-regional-grid"><IndiaComplaintMap states={data.states} selected={state} onSelect={setState}/><section className="customer-card complained-products"><div className="section-kicker">02 / PRODUCTS RANKED BY COMPLAINT VOLUME</div><div className="row"><h2>{state?`${state}: product watch`:"Most-complained products"}</h2><span className="font-mono text-xs text-muted">{state?"TOP 20 IN STATE":"TOP 100 NATIONWIDE"}</span></div><p className="muted">Complaint counts measure reported concerns, not proven violations. Select a product to inspect individual reports and decisions.</p>{!products.length?<div className="empty-signal"><span aria-hidden="true">▤</span><p>No customer complaints in this regional view.</p></div>:<ol className="product-complaint-ranking">{products.map((product,index)=><li key={product.key}><button onClick={()=>setSelected(product)}><span className="ranking-index font-mono">{String(index+1).padStart(2,"0")}</span><span className="ranking-product"><strong>{product.name}</strong><small>{product.brand}</small><span>{product.states.join(", ")}</span><em>{product.top_issue}</em></span><span className="ranking-count font-mono">{product.total}<small>COMPLAINTS</small></span><span aria-hidden="true">↗</span></button></li>)}</ol>}</section></div>
    <div className="chain-regional-grid">
      <LiveFieldComplaints key={state} state={state} version={data.version}/>
      <LiveSurveillanceFeed items={data.feed} state={state} onProduct={open}/>
    </div>

    <footer className="inspector-method-note"><span className="section-kicker">EVIDENCE & METHOD</span><p>KPI totals and regional rankings use the complete recorded dataset. The live feed shows the newest 200 records; complaint detail pages load 20 at a time. Metrology labels are limited declaration checks. Only an explicit inspector action marks a counterfeit as confirmed.</p></footer>
    {selected&&<ProductComplaintDrawer product={selected} initialState={state} includeDemo={includeDemo} version={data.version} onClose={()=>setSelected(null)} onChanged={()=>setRevision(value=>value+1)}/>}
  </main>;
}
