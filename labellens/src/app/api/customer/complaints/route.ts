import { NextResponse } from "next/server";
import { ComplaintInput } from "@/core/customer/validation";
import { domainApi,ApiError,requireData } from "@/lib/domainApi";
export async function POST(req:Request){return domainApi(["customer"],async({session,db})=>{
 const input=ComplaintInput.safeParse(await req.json().catch(()=>null));if(!input.success)throw new ApiError("Complete the product, brand, location, category and a description of 20–4000 characters.");
 const {requestId,...details}=input.data;const id=requireData(await db.rpc("ll_submit_complaint",{p_actor:session.userId,p_data:details,p_request:requestId}));return NextResponse.json({id},{status:201});
});}
