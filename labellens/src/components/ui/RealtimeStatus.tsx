"use client";
import { useEffect,useState } from "react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
export default function RealtimeStatus(){
  const [status,setStatus]=useState("Connecting live updates");
  useEffect(()=>{let stop=()=>{};const offline=()=>setStatus("Offline / saved snapshot");try{const client=supabaseBrowser();const channel=client.channel(`inspector-status-${Math.random().toString(36).slice(2)}`).on("postgres_changes",{event:"*",schema:"public",table:"inspector_dataset_version"},()=>{}).subscribe(state=>setStatus(!navigator.onLine?"Offline / saved snapshot":state==="SUBSCRIBED"?"Live updates connected":"Polling for updates"));stop=()=>{void client.removeChannel(channel).catch(()=>{});};}catch{setStatus("Polling for updates");}window.addEventListener("offline",offline);return()=>{stop();window.removeEventListener("offline",offline);};},[]);
  return <span role="status">{status}</span>;
}
