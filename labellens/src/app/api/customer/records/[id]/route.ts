import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, domainApi, requireData } from "@/lib/domainApi";
const Body=z.object({title:z.string().trim().min(1).max(120).optional(),archived:z.boolean().optional(),expectedVersion:z.string().datetime({offset:true}).optional()}).strict().refine(v=>v.title!==undefined||v.archived!==undefined);
export async function PATCH(req:Request,{params}:{params:{id:string}}){return domainApi(["customer"],async({session,db})=>{
  const input=Body.safeParse(await req.json().catch(()=>null));
  if(!input.success||!z.string().uuid().safeParse(params.id).success)throw new ApiError("Check the record and title.");
  const {expectedVersion,...patch}=input.data;
  return NextResponse.json(requireData(await db.rpc("ll_manage_scan",{p_actor:session.userId,p_scan:params.id,p_patch:patch,p_expected:expectedVersion??null})));
});}
