import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),load:vi.fn()}));
vi.mock("@/lib/auth",()=>({getSession:mocks.session}));
vi.mock("@/lib/supabaseServer",()=>({supabaseAdmin:()=>({})}));
vi.mock("@/lib/supplyChainServer",()=>({loadChain:mocks.load}));
import Notice from "./page";
import { demoChain } from "@/lib/supplyChain";
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({userId:"inspector",role:"inspector",isDemo:true});mocks.load.mockResolvedValue({...demoChain(),available:true});});
it("exports only flagged IDs for the selected distributor and state with all enforcement evidence",async()=>{
  const html=renderToStaticMarkup(await Notice({searchParams:{state:"West Bengal",distributor:"Deccan Agro Logistics"}}));
  expect(html).toContain("Legal Metrology &amp; Anti-Counterfeit Field Inspection Notice");expect(html).toContain("LL-ENF-");
  for(const text of ["BATCH-001","Kolkata","Peenya Plant","Deccan Agro Logistics","Authorized location","Frozen / seized status","SIMULATED DEMO NOTICE","Print / Save as PDF"])expect(html).toContain(text);
  expect(html).not.toContain("BATCH-002");
});
it("includes frozen IDs even before a field scan and escapes manufacturer declarations",async()=>{
  const entry={...demoChain().ids[1],frozen:true,seized:true,freezeReason:"Evidence review",originPlant:"<script>unsafe</script>"};
  mocks.load.mockResolvedValue({ids:[entry],scans:[],available:true});
  const html=renderToStaticMarkup(await Notice({searchParams:{id:entry.id}}));
  expect(html).toContain("FROZEN / RECALLED");expect(html).toContain("SEIZED");expect(html).toContain("Evidence review");
  expect(html).toContain("&lt;script&gt;unsafe&lt;/script&gt;");expect(html).not.toContain("<script>unsafe");
});
it("requires an inspector session",async()=>{
  mocks.session.mockResolvedValue({role:"customer"});await expect(Notice({searchParams:{}})).rejects.toThrow("NEXT_REDIRECT");expect(mocks.load).not.toHaveBeenCalled();
});
