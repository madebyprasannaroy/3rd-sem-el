import { NextResponse } from "next/server";
import { domainApi,ApiError } from "@/lib/domainApi";
import { ComplaintQuery } from "@/core/inspector";
import { complaintPage } from "@/lib/workspaceData";
export const dynamic="force-dynamic";
export async function GET(req:Request){return domainApi(["inspector"],async({db})=>{const input=ComplaintQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams));if(!input.success)throw new ApiError("Invalid complaint query.");return NextResponse.json(await complaintPage(db,input.data.product,input.data.state,input.data.offset));});}
