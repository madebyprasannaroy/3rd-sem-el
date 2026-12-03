import { NextResponse } from "next/server";
import { ApiError, domainApi, requireData } from "@/lib/domainApi";
import { FreezeInput, RegisterChainInput, VerifyChainInput } from "@/lib/supplyChain";
import { chainId, loadChain } from "@/lib/supplyChainServer";

export const dynamic="force-dynamic";
export async function GET(req:Request){return domainApi(["customer","manufacturer","inspector"],async({db,session})=>{
  const params=new URL(req.url).searchParams, identifier=params.get("identifier")??undefined;
  if(session.role==="customer"&&!identifier&&!session.isDemo)throw new ApiError("Enter a batch or serial ID.");
  const data=await loadChain(db,{demo:session.isDemo===true,owner:session.role==="manufacturer"?session.userId:undefined,identifier});
  return NextResponse.json(data,{headers:{"Cache-Control":"no-store"}});
});}
export async function POST(req:Request){return domainApi(["manufacturer"],async({db,session})=>{
  const input=RegisterChainInput.safeParse(await req.json().catch(()=>null));
  if(!input.success)throw new ApiError(input.error.issues[0]?.message??"Complete the route fields.");
  const row=requireData(await db.rpc("ll_register_chain_id",{p_actor:session.userId,p_data:input.data,p_demo:session.isDemo===true}));
  return NextResponse.json(chainId(row),{status:201});
});}
export async function PATCH(req:Request){return domainApi(["manufacturer","inspector"],async({db,session})=>{
  const input=FreezeInput.safeParse(await req.json().catch(()=>null));
  if(!input.success)throw new ApiError(input.error.issues[0]?.message??"Check the recall details.");
  if(session.role!=="inspector"&&input.data.seized!==undefined)throw new ApiError("Only inspectors may record seizure status.",403);
  const row=requireData(await db.rpc("ll_freeze_chain_id",{p_actor:session.userId,p_role:session.role,p_demo:session.isDemo===true,p_id:input.data.id,
    p_version:input.data.expectedVersion,p_frozen:input.data.frozen,p_reason:input.data.reason,p_seized:input.data.seized??null}));
  return NextResponse.json(chainId(row));
});}
export async function PUT(req:Request){return domainApi(["customer","manufacturer","inspector"],async({db,session})=>{
  const input=VerifyChainInput.safeParse(await req.json().catch(()=>null));
  if(!input.success)throw new ApiError("Select a registered ID, state and city.");
  if(!session.isDemo&&(input.data.simulated||input.data.counterfeit))throw new ApiError("Simulated field flags are limited to demo personas.",403);
  const result=requireData(await db.rpc("ll_verify_chain_id",{p_actor:session.userId,p_demo:session.isDemo===true,
    p_id:input.data.id,p_state:input.data.state,p_city:input.data.city,p_request:input.data.requestId,
    p_counterfeit:input.data.counterfeit,p_simulated:input.data.simulated}));
  return NextResponse.json({id:chainId(result.registry),frozenAtScan:result.frozen_at_scan});
});}
