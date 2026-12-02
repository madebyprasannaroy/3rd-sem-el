import { NextResponse } from "next/server";
import { domainApi,ApiError,requireData } from "@/lib/domainApi";
import { CaseActionInput } from "@/core/inspector";
export async function POST(req:Request){return domainApi(["inspector"],async({session,db})=>{const input=CaseActionInput.safeParse(await req.json().catch(()=>null));if(!input.success)throw new ApiError(input.error.issues[0]?.message??"Check the case action.");const v=input.data;return NextResponse.json(requireData(await db.rpc("ll_case_action",{p_actor:session.userId,p_complaint:v.complaintId,p_action:v.action,p_note:v.note,p_expected:v.expectedVersion,p_request:v.requestId,p_batch:v.batchId??null,p_confirmed:v.confirmed})));});}
