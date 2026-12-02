import { NextResponse } from "next/server";
import { z } from "zod";
import { domainApi,ApiError,requireData } from "@/lib/domainApi";
import { EVIDENCE_KEYS } from "@/core/customer/evidence";
import { canonicalizeFieldKey } from "@/core/fieldCanonical";
const keys=[...Object.keys(EVIDENCE_KEYS),"basis"];
const Body=z.object({scanId:z.string().uuid(),values:z.record(z.string().max(4000)).refine(v=>Object.keys(EVIDENCE_KEYS).every(k=>typeof v[k]==="string")&&Object.keys(v).every(k=>keys.includes(k))&&["unknown","100g","100ml","serving"].includes(v.basis)),confirmed:z.boolean(),expectedVersion:z.number().int().nonnegative()}).strict();
export async function POST(req:Request){return domainApi(["customer"],async({session,db})=>{
 const parsed=Body.safeParse(await req.json().catch(()=>null));if(!parsed.success)throw new ApiError("Check the reviewed values and nutrition basis.");const {scanId,values,confirmed,expectedVersion}=parsed.data;
 const fields=Object.fromEntries(Object.entries(EVIDENCE_KEYS).filter(([key])=>key in values).map(([key,aliases])=>[canonicalizeFieldKey(aliases[0]),values[key]]));
 fields.nutrition_basis=values.basis;
 const version=requireData(await db.rpc("ll_save_review",{p_actor:session.userId,p_scan:scanId,p_fields:fields,p_basis:values.basis,p_serving:values.servingSize??"",p_confirmed:confirmed,p_expected:expectedVersion??null}));
 return NextResponse.json({id:scanId,version});
});}
