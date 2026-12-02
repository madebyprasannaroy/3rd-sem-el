import { NextResponse } from "next/server";
import { z } from "zod";
import { domainApi, ApiError, requireData } from "@/lib/domainApi";
import { customerRecords, scanDetail, signedPhotos } from "@/lib/workspaceData";
import { ScanInput } from "@/core/customer/validation";
export const dynamic="force-dynamic";
export async function GET(req:Request){return domainApi(["customer"],async({session,db})=>{
 const id=new URL(req.url).searchParams.get("id");
 if(!id)return NextResponse.json(await customerRecords(db,session.userId));
 if(!z.string().uuid().safeParse(id).success)throw new ApiError("Invalid record identifier.");
 const complaint=requireData(await db.from("customer_complaints").select("*").eq("id",id).eq("owner_id",session.userId).maybeSingle());
 if(complaint){const assets=requireData(await db.from("complaint_assets").select("*").eq("complaint_id",id).eq("owner_id",session.userId))??[];
 const caseRow=requireData(await db.from("inspector_cases").select("status,note,updated_at").eq("id",id).maybeSingle());
 return NextResponse.json({record:{id,title:complaint.product_name,status:"submitted",record_type:"customer_complaint",scan_state:complaint.scan_state,created_at:complaint.created_at,metadata:{product:complaint.product_name,brand:complaint.brand,batch:complaint.batch_number,state:complaint.scan_state,city:complaint.city,category:complaint.category,description:complaint.description,case_status:caseRow?.status??"UNRESOLVED",latest_note:caseRow?.note??""}},fields:[],photos:await signedPhotos(db,assets)});}
 const detail=await scanDetail(db,id,session.userId);return NextResponse.json(detail);
});}
export async function POST(req:Request){return domainApi(["customer"],async({session,db})=>{
 const input=ScanInput.safeParse(await req.json().catch(()=>null));if(!input.success)throw new ApiError("Choose a valid state and product title.");
 const id=requireData(await db.rpc("ll_create_scan",{p_actor:session.userId,p_title:input.data.category??input.data.title,p_type:"product",p_request:input.data.requestId,p_state:input.data.state}));return NextResponse.json({id},{status:201});
});}
