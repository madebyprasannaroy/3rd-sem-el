import { NextResponse } from "next/server";
import { domainApi,ApiError } from "@/lib/domainApi";
import { publishedReferences } from "@/lib/workspaceData";
export const dynamic="force-dynamic";
export async function GET(req:Request){return domainApi(["customer"],async({db})=>{
 const q=new URL(req.url).searchParams;const input={product:q.get("product")??"",brand:q.get("brand")??"",fssai:q.get("fssai")??"",batch:q.get("batch")??""};if(Object.values(input).some(v=>v.length>120))throw new ApiError("Reference search is too long.");return NextResponse.json(await publishedReferences(db,input));
});}
