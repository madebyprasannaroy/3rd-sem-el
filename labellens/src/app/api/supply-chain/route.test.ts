import { beforeEach, expect, it, vi } from "vitest";
const mocks=vi.hoisted(()=>({session:vi.fn(),rpc:vi.fn(),from:vi.fn()}));
vi.mock("@/lib/auth",()=>({getSession:mocks.session}));
vi.mock("@/lib/supabaseServer",()=>({supabaseAdmin:()=>({rpc:mocks.rpc,from:mocks.from})}));
import { PATCH,PUT,POST } from "./route";
const actor="11111111-1111-4111-8111-111111111111",id="22222222-2222-4222-8222-222222222222";
const request=(body:unknown)=>new Request("http://localhost/api/supply-chain",{method:"POST",body:JSON.stringify(body)});
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({userId:actor,role:"customer"});});
it("blocks customer freeze requests before privileged database access",async()=>{
  expect((await PATCH(request({id,frozen:true,expectedVersion:0,reason:"Investigation"}))).status).toBe(403);expect(mocks.rpc).not.toHaveBeenCalled();
});
it("takes the freeze actor and demo scope from the session",async()=>{
  mocks.session.mockResolvedValue({userId:actor,role:"inspector",isDemo:true});mocks.rpc.mockResolvedValue({data:{id},error:null});
  expect((await PATCH(request({id,frozen:true,expectedVersion:2,reason:"Investigation"}))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("ll_freeze_chain_id",expect.objectContaining({p_actor:actor,p_demo:true,p_role:"inspector",p_version:2}));
});
it("rejects production simulation and client counterfeit claims",async()=>{
  expect((await PUT(request({id,state:"Karnataka",city:"Bengaluru",requestId:id,counterfeit:true,simulated:true}))).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("requires valid route fields for registration",async()=>{
  mocks.session.mockResolvedValue({userId:actor,role:"manufacturer"});
  expect((await POST(request({identifier:"SN-001",productName:"Unit"}))).status).toBe(400);expect(mocks.rpc).not.toHaveBeenCalled();
});
