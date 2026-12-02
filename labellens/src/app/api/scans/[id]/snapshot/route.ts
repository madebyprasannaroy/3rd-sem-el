import { NextResponse } from "next/server";
import { z } from "zod";
import { domainApi, ApiError } from "@/lib/domainApi";
import { scanDetail } from "@/lib/workspaceData";
export const dynamic="force-dynamic";
export async function GET(_req:Request,{params}:{params:{id:string}}){return domainApi(["customer","manufacturer","inspector"],async({session,db})=>{
  if(!z.string().uuid().safeParse(params.id).success)throw new ApiError("Local scan is awaiting synchronization.",404);
  return NextResponse.json(await scanDetail(db,params.id,session.role==="inspector"?undefined:session.userId));
});}
