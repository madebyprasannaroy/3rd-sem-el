import { z } from "zod";
import { STATES } from "./customer/types";
export const DISPATCH_STATUSES = ["ACTIVE_IN_TRANSIT", "DISTRIBUTED", "RECALLED"] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];
export interface MasterSpecs {
  product_name:string; brand:string; sku:string; fssai:string; net_quantity:string;
  mrp:string; batch_prefix:string; batch_format:string; authorized_states:string[];
  source_scan_id?:string; master_asset_id:string; manufacturer_confirmed:boolean; batch_registry_required?:boolean; is_demo?:boolean;
}
export interface MasterProduct { id:string; title:string|null; status:string; created_at:string; updated_at:string; metadata:MasterSpecs; thumbnail:string|null; batch_count:number; }
export interface BatchDispatch {
  id:string; product_id:string; batch_number:string; authorized_states:string[];
  manufacture_date:string; expiry_date:string; dispatch_date:string; dispatch_status:DispatchStatus;
  updated_at:string; scan_count:number; flag_count:number;
}
export type AlertType="MATCH"|"STATE_DIVERSION"|"SPEC_MISMATCH"|"UNREGISTERED_BATCH"|"RECALLED_BATCH"|"EXPIRED_BATCH"|"COUNTERFEIT_COMPLAINT"|"COMPLAINT"|"REVIEW_REQUIRED";
export interface ManufacturerEvent {
  id:string; manufacturer_id:string; product_id:string; source_record_id:string; batch_id:string|null;
  product_name:string; brand:string; batch_number:string; scan_state:string;
  event_kind:"FIELD_SCAN"|"COMPLAINT"; alert_type:AlertType; details:string[];
  created_at:string; updated_at:string;
}
export interface ManufacturerSnapshot { products:MasterProduct[]; batches:BatchDispatch[]; events:ManufacturerEvent[]; }

export function batchMatchesFormat(batch:string,format:string):boolean {
  if(!format)return true;
  const match=format.match(/^([A-Za-z0-9/-]*)\{(N{1,8})\}$/);
  return Boolean(match&&batch.toUpperCase().startsWith(match[1].toUpperCase())&&new RegExp(`^\\d{${match[2].length}}$`).test(batch.slice(match[1].length)));
}
export function expandBatchRange(start:string,end?:string):string[] {
  const first=start.trim().toUpperCase();
  if(!/^[A-Z0-9/-]{2,80}$/.test(first))throw new Error("Use 2–80 letters, digits, slashes or hyphens for a batch number.");
  if(!end?.trim())return [first];
  const a=first.match(/^(.*?)(\d+)$/),b=end.trim().toUpperCase().match(/^(.*?)(\d+)$/);
  if(!a||!b||a[1]!==b[1]||a[2].length!==b[2].length)throw new Error("Range endpoints must share a prefix and the same number of trailing digits.");
  const low=Number(a[2]),high=Number(b[2]);
  if(!Number.isSafeInteger(low)||!Number.isSafeInteger(high)||high<low||high-low>=100)throw new Error("Use an ascending range of at most 100 batches.");
  return Array.from({length:high-low+1},(_,i)=>`${a[1]}${String(low+i).padStart(a[2].length,"0")}`);
}
const isoDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const date=new Date(`${v}T00:00:00Z`);return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===v;},"Use a valid calendar date.");
export const MasterInput=z.object({
  scanId:z.string().uuid(), templateId:z.string().uuid().optional(), product_name:z.string().trim().min(2).max(120),brand:z.string().trim().min(2).max(120),
  sku:z.string().trim().min(2).max(80),fssai:z.string().regex(/^\d{14}$/),
  net_quantity:z.string().trim().regex(/^\d+(?:\.\d+)?\s*(?:g|kg|ml|l)$/i).refine(v=>parseFloat(v)>0),
  mrp:z.string().trim().regex(/^\d+(?:\.\d{1,2})?$/).refine(v=>Number(v)>0&&Number(v)<=10000000),
  batch_prefix:z.string().trim().regex(/^[A-Za-z0-9/-]{2,40}$/),batch_format:z.string().trim().regex(/^[A-Za-z0-9/-]*\{N{1,8}\}$/),
  authorized_states:z.array(z.enum(STATES)).min(1).max(36),master_asset_id:z.string().uuid(),manufacturer_confirmed:z.literal(true),
}).strict().refine(v=>v.batch_format.slice(0,v.batch_format.indexOf("{" )).toUpperCase()===v.batch_prefix.toUpperCase(),"Batch format must start with the batch prefix, followed by {NNN} digit placeholders.");
export const DispatchInput=z.object({
  productId:z.string().uuid(),start:z.string().trim().min(2).max(80),end:z.string().trim().max(80).optional(),
  authorized_states:z.array(z.enum(STATES)).min(1).max(36),manufacture_date:isoDate,expiry_date:isoDate,dispatch_date:isoDate,
  dispatch_status:z.enum(DISPATCH_STATUSES),
}).strict().refine(v=>v.expiry_date>=v.manufacture_date&&v.dispatch_date>=v.manufacture_date&&v.dispatch_date<=v.expiry_date,"Expiry and dispatch dates must follow manufacture; dispatch cannot be after expiry.");
export const EMPTY_MASTER:MasterSpecs={product_name:"",brand:"",sku:"",fssai:"",net_quantity:"",mrp:"",batch_prefix:"",batch_format:"",authorized_states:[],master_asset_id:"",manufacturer_confirmed:false};
