"use client";
import type { ReactNode } from "react";
import { useChainRegistry } from "./useChainRegistry";
import VerificationCard from "./VerificationCard";
/** Re-check extracted IDs as well as manual lookups; a hold overrides legacy scores. */
export default function RecallGuard({identifier,state="",city="",customer=false,children}:{identifier:string;state?:string;city?:string;customer?:boolean;children?:ReactNode}){
  const {snapshot,loading,error}=useChainRegistry(false,identifier,Boolean(identifier));
  if(!identifier)return <>{children}</>;
  const frozen=snapshot.ids.some(entry=>entry.frozen);
  return <>{snapshot.ids.map(entry=><VerificationCard key={entry.id} entry={entry} available={snapshot.available} customer={customer}
    scan={state&&city?{id:`extracted-${entry.id}`,registryId:entry.id,state,city,createdAt:"",counterfeit:false,frozenAtScan:entry.frozen,isDemo:entry.isDemo}:undefined}/>)}
    {!snapshot.available?<p role={error?"alert":"status"} className={error?"chain-alert":"chain-muted"}>{loading?"Checking current recall status…":"Recall status unavailable. Reconnect before relying on an originality result."}</p>:!frozen&&children}
    {frozen&&customer&&(!state||!city)&&<p className="chain-alert">Enter the purchase state and city in Batch &amp; Serial Verification above to report the store.</p>}
  </>;
}
