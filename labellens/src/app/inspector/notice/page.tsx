import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabaseServer";
import { loadChain } from "@/lib/supplyChainServer";
import { isDiverted, type ChainSnapshot } from "@/lib/supplyChain";
import PrintNoticeButton from "@/components/supply-chain/PrintNoticeButton";

export const dynamic="force-dynamic";
export default async function EnforcementNotice({searchParams}:{searchParams:{state?:string;distributor?:string;id?:string;runId?:string}}){
  const session=await getSession();if(!session)redirect("/login");if(session.role!=="inspector")redirect("/dashboard");
  const state=typeof searchParams.state==="string"?searchParams.state:"",distributor=typeof searchParams.distributor==="string"?searchParams.distributor:"",id=typeof searchParams.id==="string"?searchParams.id:"";
  const runId=typeof searchParams.runId==="string"?searchParams.runId:undefined;
  let data:ChainSnapshot;
  try{data=await loadChain(supabaseAdmin(),{runId,demo:Boolean(runId)||session.isDemo===true});}
  catch{return <main className="enforcement-notice"><h1>Enforcement notice unavailable</h1><p>Connect Supabase and apply migration 0009 to export current registry evidence.</p><a href="/inspector">Return to inspector dashboard</a></main>;}
  const entries=data.ids.filter(entry=>(!id||entry.id===id)&&(!distributor||entry.distributorName===distributor)&&
    data.scans.some(scan=>scan.registryId===entry.id&&(!state||scan.state===state)&&(isDiverted(entry,scan)||scan.counterfeit||entry.frozen)) ||
    ((!id||entry.id===id)&&(!distributor||entry.distributorName===distributor)&&entry.frozen&&(!state||entry.authorizedState===state)));
  const reference=`LL-ENF-${new Date().toISOString().slice(0,10).replaceAll("-","")}-${randomUUID().slice(0,8).toUpperCase()}`;
  return <main className="enforcement-notice"><div className="notice-controls chain-heading"><a href="/inspector">Return to inspector dashboard</a><PrintNoticeButton/></div>
    <h1>Legal Metrology &amp; Anti-Counterfeit Field Inspection Notice</h1>
    <p>Field inspection draft · Review and sign before service.</p>{(session.isDemo||runId)&&<p><strong>SIMULATED DEMO NOTICE — NOT FOR SERVICE</strong></p>}
    <dl className="notice-metadata"><div><dt>Notice Reference ID</dt><dd>{reference}</dd></div><div><dt>Generated at</dt><dd>{new Date().toLocaleString("en-IN",{timeZone:"Asia/Kolkata",dateStyle:"full",timeStyle:"long"})}</dd></div><div><dt>Inspector account</dt><dd>{session.userId}</dd></div><div><dt>Target state</dt><dd>{state||"All flagged states"}</dd></div><div><dt>Distributor</dt><dd>{distributor||"All distributors"}</dd></div><div><dt>Selected ID</dt><dd>{id?data.ids.find(entry=>entry.id===id)?.identifier??"Unknown ID":"All flagged IDs in scope"}</dd></div></dl>
    {!entries.length&&<p>No flagged or frozen IDs match this selection.</p>}
    {entries.map(entry=>{
      const scans=data.scans.filter(scan=>scan.registryId===entry.id&&(!state||scan.state===state));
      return <section className="notice-entry" key={entry.id}><h2>{entry.identifier} · {entry.productName}</h2><dl className="notice-metadata">
        <div><dt>Manufacturer origin</dt><dd>{entry.originPlant}</dd></div><div><dt>Origin proof / source</dt><dd>{entry.originProof}</dd></div><div><dt>Distributor</dt><dd>{entry.distributorName}</dd></div><div><dt>Authorized location</dt><dd>{entry.authorizedCity||"City not recorded"}, {entry.authorizedState}</dd></div><div><dt>Frozen / seized status</dt><dd>{entry.frozen?"FROZEN / RECALLED":"Active"} · {entry.seized?"SEIZED":"No seizure recorded"}</dd></div><div><dt>Freeze reason</dt><dd>{entry.freezeReason||"None recorded"}</dd></div><div><dt>Registry version</dt><dd>{entry.version}</dd></div></dl>
        <table><caption>Recorded scan locations and evidence flags</caption><thead><tr><th>Target city &amp; state</th><th>Timestamp (IST)</th><th>Route assessment</th><th>Counterfeit flag</th><th>Status at scan</th></tr></thead><tbody>{scans.map(scan=><tr key={scan.id}><td>{scan.city}, {scan.state}</td><td>{new Date(scan.createdAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</td><td>{isDiverted(entry,scan)?"UNAUTHORIZED / DIVERSION":"Within assigned route"}</td><td>{scan.counterfeit?"Flagged for investigation":"No flag recorded"}</td><td>{scan.frozenAtScan===null?"Not recorded":scan.frozenAtScan?"Frozen / recalled":"Not frozen"}</td></tr>)}</tbody></table>{!scans.length&&<p>No scans in the selected state. Registry hold included.</p>}
      </section>;
    })}
    <div className="notice-signature"><p>Inspection location / store: ___________________________________</p><p>Seizure inventory / case reference: ______________________________</p><p>Inspector name &amp; signature: ____________________ Date: __________</p></div>
  </main>;
}
