"use client";
import { useEffect, useRef, useState } from "react";
import type { Role } from "@/core/roles";
import { STATES } from "@/core/customer/types";
import { distributorRanking, isDiverted, type ChainId, type ChainScan } from "@/lib/supplyChain";
import { jsonRequest, requestId } from "@/components/customer/api";
import { INDIA_PATHS } from "@/components/inspector/indiaPaths";
import { useChainRegistry } from "./useChainRegistry";
import { DemoSessionControls, useDemoSession } from "./DemoSessionControls";
import FreezeButton from "./FreezeButton";
import VerificationCard from "./VerificationCard";
import FieldComplaintFeed, { printComplaints } from "@/components/inspector/FieldComplaintFeed";
import type { DemoRun } from "@/lib/demoSession";

function RegistryForm({entry,onSaved}:{entry?:ChainId;onSaved:()=>void}){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  return <form className="chain-registration" onSubmit={async event=>{
    event.preventDefault();const form=event.currentTarget;const values=Object.fromEntries(new FormData(form));setBusy(true);setMessage("");
    try{await jsonRequest("/api/supply-chain",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...values,...(entry?{id:entry.id,expectedVersion:entry.version}:{})})});setMessage("Registry route saved.");if(!entry)form.reset();onSaved();}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }}><fieldset disabled={busy}><legend>{entry?`Update route: ${entry.identifier}`:"Register a Batch / Serial ID"}</legend><div className="chain-form-grid">
    <label>Batch / Serial ID<input name="identifier" required maxLength={80} defaultValue={entry?.identifier} readOnly={Boolean(entry)} placeholder="BATCH-101 or SN-101"/></label>
    <label>Product name<input name="productName" required minLength={2} maxLength={160} defaultValue={entry?.productName} readOnly={Boolean(entry)}/></label>
    <label>Factory origin<input name="originPlant" required minLength={2} maxLength={160} defaultValue={entry?.originPlant} placeholder="Plant, city, state"/></label>
    <label>Distributor name<input name="distributorName" required minLength={2} maxLength={160} defaultValue={entry?.distributorName}/></label>
    <label>Authorized state<select name="authorizedState" required defaultValue={entry?.authorizedState??""}><option value="">Select state</option>{STATES.map(state=><option key={state}>{state}</option>)}</select></label>
    <label>Authorized city<input name="authorizedCity" required minLength={2} maxLength={160} defaultValue={entry?.authorizedCity}/></label>
  </div><button type="submit">{busy?"Saving…":"Save registry route"}</button></fieldset>{message&&<p role="status">{message}</p>}</form>;
}

function Traceback({entry,scans,role,available,demo,onClose,onChanged}:{entry:ChainId;scans:ChainScan[];role:Role;available:boolean;demo:boolean;onClose:()=>void;onChanged:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);const latest=[...scans].sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
  useEffect(()=>{const node=ref.current,previous=document.activeElement as HTMLElement|null;node?.showModal();return()=>{node?.close();previous?.focus();};},[]);
  return <dialog ref={ref} className="chain-drawer" onCancel={onClose} aria-labelledby="chain-traceback-title"><div className="chain-heading"><h2 id="chain-traceback-title">{role==="inspector"?"Inspector Traceback":"Registry Route"} · {entry.identifier}</h2><button onClick={onClose} aria-label="Close traceback">Close</button></div>
    <VerificationCard entry={entry} scan={latest} available={available} verified={Boolean(latest)}/>
    <FreezeButton entry={entry} available={available} onChanged={onChanged} inspector={role==="inspector"}/>
    {role==="inspector"&&<a className="chain-button" target="_blank" rel="noopener noreferrer" href={`/inspector/notice?id=${entry.id}${entry.demoRunId?"&runId="+entry.demoRunId:""}`}>Export Enforcement Notice (PDF)</a>}
    {role==="manufacturer"&&entry.manufacturerId&&<RegistryForm key={`${entry.id}-${entry.version}`} entry={entry} onSaved={onChanged}/>}
    <h3>Recorded field evidence</h3><ul className="chain-evidence">{scans.map(scan=><li key={scan.id}>{scan.city}, {scan.state} · {new Date(scan.createdAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} · {isDiverted(entry,scan)?"Diversion":"Within assigned route"}{scan.counterfeit?" · Counterfeit flag":""}{scan.frozenAtScan?" · Frozen at scan":""}{scan.isDemo?" · Simulated":""}</li>)}</ul>
  </dialog>;
}

type ConsoleProps = {role:Role;demo?:boolean;identifier?:string;scanState?:string;scanCity?:string};

export default function SupplyChainConsole(props: ConsoleProps) {
  const state = useDemoSession();
  const runId = state.session?.runId ?? undefined;
  return <>
    <DemoSessionControls role={props.role} state={state}/>
    <RegistryConsole key={runId ?? "normal"} {...props} demo={Boolean(runId)||props.demo} runId={runId} session={state.session}/>
  </>;
}

function RegistryConsole({role,demo=false,identifier,scanState="",scanCity="",runId,session}:ConsoleProps & {runId?:string;session?:DemoRun}){
  const [query,setQuery]=useState(identifier??(role==="customer"&&demo&&!runId?"BATCH-001":"")),[lookup,setLookup]=useState(identifier??(role==="customer"&&demo&&!runId?"BATCH-001":""));
  const [state,setState]=useState(""),[distributor,setDistributor]=useState(""),[kind,setKind]=useState("ALL");
  const [selected,setSelected]=useState(""),[leaksOnly,setLeaksOnly]=useState(false);
  const [crossStateOnly,setCrossStateOnly]=useState(false);
  const [locationState,setLocationState]=useState(scanState||"Karnataka"),[city,setCity]=useState(scanCity||"Bengaluru");
  const [verification,setVerification]=useState<{id:string;entry:ChainId;scan:ChainScan}|null>(null);
  const [busy,setBusy]=useState(false),[actionError,setActionError]=useState("");
  const [reportError,setReportError]=useState("");
  const pendingScan=useRef<{signature:string;requestId:string}|null>(null);
  const {snapshot,error,loading,refresh}=useChainRegistry(demo,role==="customer"?lookup||undefined:undefined,role!=="customer"||demo||Boolean(lookup),runId);
  useEffect(()=>{if(identifier!==undefined){setQuery(identifier);setLookup(identifier);setVerification(null);}},[identifier]);
  const ranking=distributorRanking(snapshot.ids,snapshot.scans);
  const leaked=(entry:ChainId)=>snapshot.scans.some(scan=>scan.registryId===entry.id&&(isDiverted(entry,scan)||scan.counterfeit));
  const visible=snapshot.ids.filter(entry=>(kind==="ALL"||entry.kind===kind)&&(!distributor||entry.distributorName===distributor)&&
    (!state||snapshot.scans.some(scan=>scan.registryId===entry.id&&scan.state===state))&&(!leaksOnly||leaked(entry))&&(!crossStateOnly||snapshot.scans.some(scan=>scan.registryId===entry.id&&scan.state.toLowerCase()!==entry.authorizedState.toLowerCase()))&&
    (role==="customer"?entry.identifier===lookup.trim().toUpperCase():!query||`${entry.identifier} ${entry.productName}`.toLowerCase().includes(query.toLowerCase())));
  const active=snapshot.ids.find(entry=>entry.id===selected);
  const demoComplaints = role === "inspector" && runId ? (session?.complaints ?? []).flatMap(complaint => {
    const entry = snapshot.ids.find(item => item.identifier === complaint.batch);
    if ((state && complaint.state !== state) || (distributor && entry?.distributorName !== distributor)
      || (kind !== "ALL" && entry?.kind !== kind) || (leaksOnly && (!entry || !leaked(entry)))
      || (crossStateOnly && (!entry || !snapshot.scans.some(scan => scan.registryId === entry.id && scan.state !== entry.authorizedState)))
      || (query && !`${complaint.batch} ${complaint.product || entry?.productName || ""}`.toLowerCase().includes(query.toLowerCase()))) return [];
    const status = [entry?.frozen && "FROZEN / RECALLED", entry?.seized && "SEIZED", entry && leaked(entry) && "FIELD FLAG"].filter(Boolean);
    return [{
      id: complaint.id, product: complaint.product || entry?.productName || "",
      batch: complaint.batch, state: complaint.state, city: complaint.city,
      category: complaint.issue, description: complaint.description || complaint.issue,
      severity: complaint.severity || (complaint.issue === "Frozen stock reported" ? "Critical" : "Medium"),
      timestamp: complaint.timestamp ?? session?.generatedAt ?? "",
      status: status.join(", ") || "No registry flag recorded",
    }];
  }).sort((a,b) => b.timestamp.localeCompare(a.timestamp)) : [];
  const currentChecked=verification?snapshot.ids.find(entry=>entry.id===verification.id):undefined;
  const checked=verification&&(!currentChecked||verification.entry.version>currentChecked.version)?verification.entry:currentChecked;
  const stateRanking=STATES.map(name=>({name,count:snapshot.scans.filter(scan=>scan.state===name&&snapshot.ids.some(entry=>entry.id===scan.registryId&&(isDiverted(entry,scan)||scan.counterfeit))).length})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name));
  const noticeQuery=new URLSearchParams();if(runId)noticeQuery.set("runId",runId);if(state)noticeQuery.set("state",state);if(distributor)noticeQuery.set("distributor",distributor);
  async function verify(entry:ChainId,simulated=false){
    setBusy(true);setActionError("");
    const signature=JSON.stringify([entry.id,locationState,city,simulated]);
    if(pendingScan.current?.signature!==signature)pendingScan.current={signature,requestId:requestId()};
    try{const result=await jsonRequest<{id:ChainId;frozenAtScan:boolean}>(runId?`/api/supply-chain?runId=${runId}`:"/api/supply-chain",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:entry.id,state:locationState,city,requestId:pendingScan.current.requestId,simulated})});
      setVerification({id:entry.id,entry:result.id,scan:{id:pendingScan.current.requestId,registryId:entry.id,state:locationState,city,createdAt:new Date().toISOString(),counterfeit:false,frozenAtScan:result.frozenAtScan,isDemo:entry.isDemo}});pendingScan.current=null;refresh();
    }catch(e){setVerification(null);setActionError((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="chain-console" aria-label="Supply-chain registry and anti-counterfeit controls">
    <div className="chain-heading"><div><h2>{role==="customer"?"Batch & Serial Verification":"Supply-Chain & Anti-Counterfeit Registry"}</h2>{demo&&!runId&&<p>100-Batch Regional Diversion Demo · High-Value Serialized Unit Traceability Demo (20 units)</p>}</div><button onClick={refresh} disabled={loading}>{loading?"Refreshing…":"Refresh registry"}</button></div>
    {error&&<p role="alert" className="chain-alert">{snapshot.error??"Supabase recall status unavailable. Apply migration 0009 and reconnect before verifying or changing an ID."}</p>}
    {role==="inspector"&&<div className="chain-regional-grid">
      <section className="chain-panel"><h3>State Ranking &amp; India Map</h3><div className="chain-state-map"><svg viewBox="0 0 760 820" role="group" aria-label="Flagged field scans by state"><title>State diversion and counterfeit flags</title>{INDIA_PATHS.map(shape=>{const count=stateRanking.find(item=>item.name===shape.name)?.count??0;return <g key={shape.name} role="button" tabIndex={0} aria-label={`${shape.name}: ${count} flagged scans`} aria-pressed={state===shape.name} onClick={()=>setState(state===shape.name?"":shape.name)} onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();setState(state===shape.name?"":shape.name);}}}><title>{`${shape.name}: ${count}`}</title><path d={shape.path} fill={state===shape.name?"#2563eb":count?"#e07042":"#cbd5e1"} stroke="var(--card-bg,#fff)" strokeWidth="1.5"/>{shape.tiny&&<circle cx={shape.center[0]} cy={shape.center[1]} r="7" fill={count?"#e07042":"#94a3b8"}/>}</g>;})}</svg></div>
        <ol className="chain-state-ranking">{stateRanking.filter(item=>item.count>0).map(item=><li key={item.name}><button aria-pressed={state===item.name} onClick={()=>setState(state===item.name?"":item.name)}>{item.name}: {item.count} flagged scans</button></li>)}</ol><small>Demo scans are simulated. Map boundaries are generalized.</small><a href="/india-map-attribution.txt">Map attribution</a>
      </section>
      <section className="chain-panel"><h3>Distributor Leak Accountability</h3><p className="chain-muted">Leak rate counts distinct IDs scanned outside their assigned state. Repeat scans count once per ID.</p><div className="chain-table-scroll"><table><thead><tr><th>Distributor</th><th>Assigned batches / units</th><th>Out-of-state IDs</th><th>Leak rate</th><th>Counterfeit flags</th><th>Action</th></tr></thead><tbody>{ranking.map(item=><tr key={item.name}><td>{item.name}</td><td>{item.batches} / {item.serials}<small>{item.total} total IDs</small></td><td>{item.diversions}</td><td>{item.rate.toFixed(1)}%</td><td>{item.counterfeit}</td><td><button onClick={()=>{setDistributor(item.name);setLeaksOnly(true);setCrossStateOnly(true);setState("");}}>View leaked IDs</button><a target="_blank" rel="noopener noreferrer" href={`/inspector/notice?distributor=${encodeURIComponent(item.name)}${runId?"&runId="+runId:""}`}>Export notice</a></td></tr>)}</tbody></table></div></section>
    </div>}
    {role==="inspector"&&runId&&<FieldComplaintFeed items={demoComplaints} error={reportError} onExport={()=>{
      const report=window.open("","_blank");
      if(!report){setReportError("Allow pop-ups to open the complaints report.");return;}
      report.opener=null;
      setReportError("");
      printComplaints(demoComplaints, ["Simulated complaints",state,distributor].filter(Boolean).join(" · "),report);
    }}/>}
    {role==="customer"&&runId&&!lookup&&snapshot.ids.length>0&&<button type="button" onClick={()=>{
      const identifier=snapshot.ids[0].identifier;
      setQuery(identifier);setLookup(identifier);
    }}>Choose a batch from this run</button>}
    <form className="chain-filters" onSubmit={event=>{event.preventDefault();setLookup(query.trim().toUpperCase());setVerification(null);}}>
      <label>{role==="customer"?"Batch / Serial ID":"Search IDs"}<input value={query} onChange={event=>{setQuery(event.target.value);if(role==="customer")setVerification(null);}} placeholder="BATCH-001 or SN-001" maxLength={80}/></label>
      {role==="customer"?<button type="submit" disabled={!query.trim()}>Look up ID</button>:<>
        <label>ID type<select aria-label="ID type" value={kind} onChange={e=>setKind(e.target.value)}><option value="ALL">All IDs</option><option value="BATCH">Batches</option><option value="SERIAL">Serialized units</option></select></label>
        <label>Scan state<select value={state} onChange={e=>setState(e.target.value)}><option value="">All states</option>{STATES.map(name=><option key={name}>{name}</option>)}</select></label>
        <label>Distributor<select value={distributor} onChange={e=>{setDistributor(e.target.value);setCrossStateOnly(false);}}><option value="">All distributors</option>{ranking.map(item=><option key={item.name}>{item.name}</option>)}</select></label>
        <label className="chain-checkbox"><input type="checkbox" checked={leaksOnly} onChange={e=>{setLeaksOnly(e.target.checked);setCrossStateOnly(false);}}/>Flagged IDs only</label>
        <button type="button" onClick={()=>{setState("");setDistributor("");setLeaksOnly(false);setCrossStateOnly(false);setQuery("");setKind("ALL");}}>Clear filters</button>
      </>}
    </form>
    <div className="chain-filters"><label>Field scan state<select value={locationState} onChange={e=>{setLocationState(e.target.value);setVerification(null);}}>{STATES.map(name=><option key={name}>{name}</option>)}</select></label><label>Field scan city<input value={city} onChange={e=>{setCity(e.target.value);setVerification(null);}} minLength={2} maxLength={160}/></label>
      {role==="inspector"&&<a className="chain-button" target="_blank" rel="noopener noreferrer" href={`/inspector/notice?${noticeQuery}`}>Export Enforcement Notice (PDF)</a>}</div>
    {actionError&&<p className="chain-error" role="alert">{actionError}</p>}
    {checked&&verification&&<VerificationCard key={`${checked.id}-${verification.scan.id}`} entry={checked} scan={verification.scan} available={snapshot.available} verified customer={role==="customer"}/>}
    {role==="customer"&&visible.map(entry=><div key={entry.id} className="chain-panel">
      {checked?.id!==entry.id&&<VerificationCard entry={entry} available={snapshot.available} customer scan={{id:"pending",registryId:entry.id,state:locationState,city,createdAt:"",counterfeit:false,frozenAtScan:entry.frozen,isDemo:entry.isDemo}}/>}
      <button disabled={busy||!snapshot.available||city.trim().length<2} onClick={()=>void verify(entry)}>Verify {entry.identifier}</button>{demo&&<button disabled={busy||!snapshot.available||city.trim().length<2} onClick={()=>void verify(entry,true)}>Simulate field scan</button>}
    </div>)}
    {role!=="customer"&&<div className="chain-table-scroll"><table><caption>{visible.length} registered IDs{demo?" · SIMULATED DEMO DATA":""}</caption><thead><tr><th>ID / Product</th><th>Origin</th><th>Distributor</th><th>Authorized destination</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visible.map(entry=><tr key={entry.id}>
      <td><strong>{entry.identifier}</strong><small>{entry.productName}{entry.unitCount? ` · ${entry.unitCount} units`: ""}</small></td><td>{entry.originPlant}</td><td>{entry.distributorName}</td><td>{entry.authorizedCity||"City not recorded"}, {entry.authorizedState}</td><td>{entry.frozen?"FROZEN / RECALLED":entry.seized?"SEIZED":"Active"}{leaked(entry)&&<small>Field flags recorded</small>}</td>
      <td><button onClick={()=>setSelected(entry.id)}>{role==="inspector"?"Traceback":"Manage route"}</button><FreezeButton entry={entry} available={snapshot.available} onChanged={refresh}/>{demo&&<button disabled={busy||!snapshot.available||city.trim().length<2} onClick={()=>void verify(entry,true)}>Simulate field scan</button>}</td>
    </tr>)}</tbody></table></div>}
    {!loading&&!visible.length&&<p className="chain-muted">{role==="customer"&&!lookup?"Enter a Batch ID or Serial ID to verify.":"No registered IDs match this view."}</p>}
    {role==="manufacturer"&&!runId&&<RegistryForm onSaved={refresh}/>}
    {active&&role!=="customer"&&<Traceback entry={active} scans={snapshot.scans.filter(scan=>scan.registryId===active.id)} role={role} available={snapshot.available} demo={demo} onClose={()=>setSelected("")} onChanged={refresh}/>}
  </section>;
}
