import { NextResponse } from "next/server";
import { z } from "zod";
import { domainApi,ApiError,requireData } from "@/lib/domainApi";
const Body=z.object({title:z.string().trim().max(120).default(""),requestId:z.string().uuid()}).strict();
export async function POST(req:Request){return domainApi(["manufacturer"],async({session,db})=>{const input=Body.safeParse(await req.json().catch(()=>null));if(!input.success)throw new ApiError("Invalid draft title.");const id=requireData(await db.rpc("ll_create_scan",{p_actor:session.userId,p_title:input.data.title,p_type:"draft_label",p_request:input.data.requestId}));return NextResponse.json({id},{status:201});});}
