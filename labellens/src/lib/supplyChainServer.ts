import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChainId, ChainScan, ChainSnapshot } from "./supplyChain";
import { requireData } from "./domainApi";
type Row = Record<string, any>;
export function chainId(row: Row): ChainId {
  return {id:row.id,identifier:row.identifier,kind:row.kind,productName:row.product_name,
    manufacturerId:row.manufacturer_id,batchRegistryId:row.batch_registry_id,originPlant:row.origin_plant,
    distributorName:row.distributor_name,authorizedState:row.authorized_state,authorizedCity:row.authorized_city,
    frozen:row.frozen,freezeReason:row.freeze_reason,frozenBy:row.frozen_by,seized:row.seized,
    version:Number(row.version),isDemo:row.is_demo,originProof:row.origin_proof,demoRunId:row.demo_run_id,unitCount:row.unit_count};
}
export function chainScan(row: Row): ChainScan {
  return {id:row.id,registryId:row.registry_id,state:row.scan_state,city:row.scan_city,
    createdAt:row.created_at,counterfeit:row.counterfeit,frozenAtScan:row.frozen_at_scan,isDemo:row.is_demo};
}
export async function loadChain(db: SupabaseClient, options: {owner?:string;demo:boolean;identifier?:string;runId?:string}): Promise<ChainSnapshot> {
  const ids: ChainId[]=[];
  for(let offset=0;;offset+=1000) {
    let query=db.from("supply_chain_ids").select("*").eq("is_demo",options.demo).order("id").range(offset,offset+999);
    query=options.runId?query.eq("demo_run_id",options.runId):query.is("demo_run_id",null);
    if(options.owner&&!options.runId)query=options.demo?query.or(`manufacturer_id.is.null,manufacturer_id.eq.${options.owner}`):query.eq("manufacturer_id",options.owner);
    if(options.identifier)query=query.eq("identifier",options.identifier.trim().toUpperCase());
    const rows=requireData(await query)??[];ids.push(...rows.map(chainId));if(rows.length<1000)break;
  }
  const scans: ChainScan[]=[];
  // Chunk to stay below PostgREST URL limits; page all evidence, not a recent-feed sample.
  for(let start=0;start<ids.length;start+=100)for(let offset=0;;offset+=1000){
    const rows=requireData(await db.from("supply_chain_scans").select("*").in("registry_id",ids.slice(start,start+100).map(id=>id.id)).order("id").range(offset,offset+999))??[];
    scans.push(...rows.map(chainScan));if(rows.length<1000)break;
  }
  // Existing OCR/customer complaints already persist their evidence in the field-event ledger.
  // Include it here so both scanning paths contribute to the same traceback and ranking.
  const linked=ids.filter(id=>id.batchRegistryId);
  for(let start=0;start<linked.length;start+=100)for(let offset=0;;offset+=1000){
    const rows=requireData(await db.from("manufacturer_field_events").select("id,batch_id,scan_state,created_at,alert_type,source_record_id,event_kind").in("batch_id",linked.slice(start,start+100).map(id=>id.batchRegistryId)).order("id").range(offset,offset+999))??[];
    for(let sourceOffset=0;sourceOffset<rows.length;sourceOffset+=100){
      const chunk=rows.slice(sourceOffset,sourceOffset+100);
      const sourceGroups=await Promise.all(["COMPLAINT","FIELD_SCAN"].map(async kind=>{
        const sourceIds=[...new Set(chunk.filter(row=>row.event_kind===kind).map(row=>row.source_record_id))];
        if(!sourceIds.length)return [];
        return requireData(await db.from(kind==="COMPLAINT"?"customer_complaints":"scans").select(kind==="COMPLAINT"?"id,city":"id,scan_city").in("id",sourceIds))??[];
      }));
      const sources=sourceGroups.flat() as Row[];
      for(const row of chunk){
        const entry=linked.find(id=>id.batchRegistryId===row.batch_id)!;
        const source=sources.find(item=>item.id===row.source_record_id);
        scans.push({id:`field-${row.id}`,registryId:entry.id,state:row.scan_state,city:source?.city??source?.scan_city??"",
          createdAt:row.created_at,counterfeit:["SPEC_MISMATCH","COUNTERFEIT_COMPLAINT"].includes(row.alert_type),frozenAtScan:null,isDemo:false});
      }
    }
    if(rows.length<1000)break;
  }
  return {ids,scans,available:true};
}
