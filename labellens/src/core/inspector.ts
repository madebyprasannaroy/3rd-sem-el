import { z } from "zod";
import { STATES } from "./customer/types";
export const CASE_ACTIONS=["UNDER_INVESTIGATION","CONFIRM_COUNTERFEIT","RECALL_BATCH","RESOLVE","DISMISS"] as const;
export type CaseAction=(typeof CASE_ACTIONS)[number];
export type CaseStatus="UNRESOLVED"|"UNDER_INVESTIGATION"|"CONFIRMED_COUNTERFEIT"|"RECALLED"|"RESOLVED"|"DISMISSED";
export interface DispatchMatch {batch_id:string|null;batch_number:string;product_name:string;authorized_states:string[];dispatch_status:string;state_mismatch:boolean;alert_type:string;details:string[];is_demo:boolean;}
export interface InspectorKpis {total_scans:number;diversion_scans:number;suspect_scans:number;active_complaints:number;unresolved_complaints:number;verified_counterfeit:number;hotspot_state:string|null;hotspot_count:number;top_flagged_product:string|null;top_flagged_count:number;}
export interface StateComplaintSummary {state:string;total:number;active:number;top_product:string|null;diversions:number;products:ComplaintProduct[];}
export interface ComplaintProduct {key:string;name:string;brand:string;total:number;active:number;states:string[];top_issue:string;is_demo:boolean;}
export interface SurveillanceItem {id:string;source_id:string;kind:"SCAN"|"COMPLAINT";product_key:string;product_name:string;brand:string;batch_number:string;scan_state:string;city:string;created_at:string;updated_at:string;status:string;case_status:CaseStatus|null;metrology_status:"PENDING"|"PASS"|"FAIL";metrology_issues:string[];matches:DispatchMatch[];is_demo:boolean;}
export interface InspectorSnapshot {version:number;kpis:InspectorKpis;states:StateComplaintSummary[];products:ComplaintProduct[];feed:SurveillanceItem[];demo_loaded:boolean;}
export interface InspectorCase {id:string;status:CaseStatus;confirmed_counterfeit:boolean;note:string;version:number;updated_at:string;}
export interface ComplaintPhoto {id:string;panel:string;url:string|null;}
export interface InspectorComplaint {id:string;product_key:string;product_name:string;brand:string;batch_number:string;scan_state:string;city:string;category:string;description:string;created_at:string;is_demo:boolean;case:InspectorCase;matches:DispatchMatch[];photos:ComplaintPhoto[];image_notice?:string;}
export interface ComplaintPage {items:InspectorComplaint[];total:number;nextOffset:number|null;}
export const EMPTY_INSPECTOR:InspectorSnapshot={version:0,kpis:{total_scans:0,diversion_scans:0,suspect_scans:0,active_complaints:0,unresolved_complaints:0,verified_counterfeit:0,hotspot_state:null,hotspot_count:0,top_flagged_product:null,top_flagged_count:0},states:[],products:[],feed:[],demo_loaded:false};
export const CaseActionInput=z.object({complaintId:z.string().uuid(),action:z.enum(CASE_ACTIONS),note:z.string().trim().min(20).max(2000),expectedVersion:z.number().int().nonnegative(),requestId:z.string().uuid(),batchId:z.string().uuid().optional(),confirmed:z.boolean().default(false)}).strict().superRefine((value,ctx)=>{
  if(["CONFIRM_COUNTERFEIT","RECALL_BATCH"].includes(value.action)&&!value.confirmed)ctx.addIssue({code:"custom",message:"Explicit evidence review confirmation is required."});
  if(value.action==="RECALL_BATCH"&&!value.batchId)ctx.addIssue({code:"custom",message:"Select the matched registered batch to recall."});
});
export const ComplaintQuery=z.object({product:z.string().regex(/^[a-f0-9]{32}$/),state:z.enum(STATES).optional(),offset:z.coerce.number().int().min(0).max(1000000).default(0),includeDemo:z.enum(["true","false"]).default("true")});
export function heatLevel(count:number):"neutral"|"low"|"moderate"|"high" {return count===0?"neutral":count<=2?"low":count<=5?"moderate":"high";}
export type SurveillanceFilter="all"|"diversion"|"metrology"|"complaints";
export function filterSurveillance(items:SurveillanceItem[],filter:SurveillanceFilter,state=""){
  return items.filter(item=>(!state||item.scan_state===state)&&(filter==="all"||filter==="complaints"&&item.kind==="COMPLAINT"||filter==="metrology"&&item.metrology_status==="FAIL"||filter==="diversion"&&item.matches.some(match=>match.state_mismatch||["STATE_DIVERSION","SPEC_MISMATCH","UNREGISTERED_BATCH","RECALLED_BATCH","EXPIRED_BATCH","COUNTERFEIT_COMPLAINT"].includes(match.alert_type))));
}
