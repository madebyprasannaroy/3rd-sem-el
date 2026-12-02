import { NextResponse } from "next/server";
import { domainApi,ApiError,requireData } from "@/lib/domainApi";
import { DispatchInput,expandBatchRange } from "@/core/manufacturer";
export async function POST(req:Request){return domainApi(["manufacturer"],async({session,db})=>{const input=DispatchInput.safeParse(await req.json().catch(()=>null));if(!input.success)throw new ApiError(input.error.issues[0]?.message??"Check dispatch details.");const {productId,start,end,...details}=input.data;let batch_numbers:string[];try{batch_numbers=expandBatchRange(start,end);}catch(e){throw new ApiError((e as Error).message);}const saved=requireData(await db.rpc("ll_save_dispatch",{p_actor:session.userId,p_product:productId,p_data:{...details,batch_numbers}}));return NextResponse.json({saved});});}
