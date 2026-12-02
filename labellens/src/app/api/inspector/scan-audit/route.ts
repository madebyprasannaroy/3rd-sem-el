import { NextResponse } from "next/server";
import { z } from "zod";
import { domainApi,ApiError } from "@/lib/domainApi";
import { scanDetail } from "@/lib/workspaceData";
import { readEvidence } from "@/core/customer/evidence";
export const dynamic="force-dynamic";
export async function GET(req:Request){return domainApi(["inspector"],async({db})=>{const id=new URL(req.url).searchParams.get("id");if(!z.string().uuid().safeParse(id).success)throw new ApiError("Invalid scan identifier.");const detail=await scanDetail(db,id!);return NextResponse.json({...readEvidence(detail.fields,detail.record.title??""),confirmed:detail.record.metadata.review_confirmed,id});});}
