"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { demoChain, type ChainSnapshot } from "@/lib/supplyChain";
import { jsonRequest, requestId } from "@/components/customer/api";

export function useChainRegistry(demo: boolean, identifier?: string, enabled=true, runId?:string) {
  const [snapshot,setSnapshot]=useState<ChainSnapshot>({ids:[],scans:[],available:false});
  const [error,setError]=useState(""); const [loading,setLoading]=useState(false);
  const [revision,setRevision]=useState(0);const generation=useRef(0);
  const refresh=useCallback(()=>setRevision(n=>n+1),[]);
  useEffect(()=>{
    if(!enabled){setSnapshot({ids:[],scans:[],available:false});return;}
    const controller=new AbortController();const current=++generation.current;let running=false;
    const load=async()=>{
      if(running)return;running=true;setLoading(true);
      try{
        const params=new URLSearchParams();
        if(runId)params.set("runId",runId);
        if(identifier)params.set("identifier",identifier);
        const query=params.size?`?${params}`:"";
        const data=await jsonRequest<ChainSnapshot>(`/api/supply-chain${query}`,{cache:"no-store",signal:controller.signal});
        if(!controller.signal.aborted&&current===generation.current){setSnapshot(data);setError("");}
      }catch(e){if(!controller.signal.aborted&&current===generation.current){
        setError((e as Error).message);
        setSnapshot(previous=>{
          if(previous.ids.length)return {...previous,available:false};
          if(!demo||runId)return {ids:[],scans:[],available:false};
          const preview=demoChain();return {...preview,ids:identifier?preview.ids.filter(id=>id.identifier===identifier.toUpperCase()):preview.ids};
        });
      }}finally{running=false;if(!controller.signal.aborted)setLoading(false);}
    };
    void load();const timer=window.setInterval(()=>void load(),5000);
    const wake=()=>void load();window.addEventListener("focus",wake);window.addEventListener("online",wake);
    let stop=()=>{};
    try{const client=supabaseBrowser();const channel=client.channel(`chain-${requestId()}`)
      .on("postgres_changes",{event:"*",schema:"public",table:"supply_chain_ids"},wake).subscribe();
      stop=()=>{void client.removeChannel(channel).catch(()=>{});};}catch{/* Authorized polling remains active. */}
    return()=>{controller.abort();window.clearInterval(timer);window.removeEventListener("focus",wake);window.removeEventListener("online",wake);stop();};
  },[demo,identifier,enabled,revision,runId]);
  return {snapshot,error,loading,refresh};
}
