import { NextResponse } from "next/server";
import { z } from "zod";
import { domainApi,ApiError,requireData } from "@/lib/domainApi";
import { manufacturerSnapshot,scanDetail } from "@/lib/workspaceData";
import { MasterInput } from "@/core/manufacturer";
export const dynamic="force-dynamic";
export async function GET(req:Request){return domainApi(["manufacturer"],async({session,db})=>{const id=new URL(req.url).searchParams.get("id");if(!id)return NextResponse.json(await manufacturerSnapshot(db,session.userId));if(!z.string().uuid().safeParse(id).success)throw new ApiError("Invalid draft identifier.");return NextResponse.json(await scanDetail(db,id,session.userId));});}
export async function POST(req:Request){return domainApi(["manufacturer"],async({session,db})=>{const input=MasterInput.safeParse(await req.json().catch(()=>null));if(!input.success)throw new ApiError(input.error.issues[0]?.message??"Check the master specifications.");const {scanId,templateId,...specs}=input.data;const id=requireData(await db.rpc("ll_save_master",{p_actor:session.userId,p_scan:scanId,p_template:templateId??null,p_data:specs}));return NextResponse.json({id});});}
