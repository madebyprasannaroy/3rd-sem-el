import { describe,it,expect } from "vitest";
import { STATES } from "./customer/types";
import { CaseActionInput,ComplaintQuery,heatLevel,filterSurveillance,type SurveillanceItem } from "./inspector";
import { INDIA_PATHS } from "@/components/inspector/indiaPaths";
const id="11111111-1111-4111-8111-111111111111";
describe("inspector decisions",()=>{
  const action={complaintId:id,action:"UNDER_INVESTIGATION",note:"I have opened an investigation of the supporting evidence.",expectedVersion:0,requestId:id};
  it("requires an evidence note and exact case version",()=>{expect(CaseActionInput.safeParse(action).success).toBe(true);expect(CaseActionInput.safeParse({...action,note:"short"}).success).toBe(false);expect(CaseActionInput.safeParse({...action,expectedVersion:-1}).success).toBe(false);});
  it("requires explicit confirmation for counterfeit and recall",()=>{expect(CaseActionInput.safeParse({...action,action:"CONFIRM_COUNTERFEIT"}).success).toBe(false);expect(CaseActionInput.safeParse({...action,action:"CONFIRM_COUNTERFEIT",confirmed:true}).success).toBe(true);expect(CaseActionInput.safeParse({...action,action:"RECALL_BATCH",confirmed:true}).success).toBe(false);expect(CaseActionInput.safeParse({...action,action:"RECALL_BATCH",confirmed:true,batchId:id}).success).toBe(true);});
  it("does not accept forged actors or arbitrary complaint keys",()=>{expect(CaseActionInput.safeParse({...action,actor_id:"other"}).success).toBe(false);expect(ComplaintQuery.safeParse({product:"not-a-product",offset:0}).success).toBe(false);expect(ComplaintQuery.safeParse({product:"a".repeat(32),state:"Karnataka",offset:"20"}).success).toBe(true);});
});
describe("self-contained SVG and heat classification",()=>{
  it("contains each canonical Indian state / UT exactly once",()=>{expect(INDIA_PATHS).toHaveLength(36);expect(new Set(INDIA_PATHS.map(path=>path.name)).size).toBe(36);expect([...INDIA_PATHS.map(path=>path.name)].sort()).toEqual([...STATES].sort());expect(INDIA_PATHS.every(shape=>shape.path.startsWith("M")&&shape.path.endsWith("Z"))).toBe(true);});
  it("uses explicit absolute complaint-volume thresholds",()=>{expect([0,1,2,3,5,6,100].map(heatLevel)).toEqual(["neutral","low","low","moderate","moderate","high","high"]);});
});
describe("surveillance filters",()=>{
  const base:SurveillanceItem={id:"scan:1",source_id:id,kind:"SCAN",product_key:"a".repeat(32),product_name:"Fixture",brand:"Demo",batch_number:"KA-101",scan_state:"Maharashtra",city:"",created_at:"2026-01-01",updated_at:"2026-01-01",status:"reviewed",case_status:null,metrology_status:"PENDING",metrology_issues:[],matches:[],is_demo:false};
  const complaint={...base,id:"complaint:1",kind:"COMPLAINT" as const};
  const fail={...base,id:"scan:fail",metrology_status:"FAIL" as const};
  const mismatch={...base,id:"scan:mismatch",matches:[{batch_id:id,batch_number:"KA-101",product_name:"Fixture",authorized_states:["Karnataka"],dispatch_status:"DISTRIBUTED",state_mismatch:true,alert_type:"STATE_DIVERSION",details:[],is_demo:false}]};
  it("separates complaints, confirmed checklist flags and state anomalies",()=>{const items=[base,complaint,fail,mismatch];expect(filterSurveillance(items,"all")).toHaveLength(4);expect(filterSurveillance(items,"complaints")).toEqual([complaint]);expect(filterSurveillance(items,"metrology")).toEqual([fail]);expect(filterSurveillance(items,"diversion")).toEqual([mismatch]);expect(filterSurveillance(items,"all","Delhi")).toHaveLength(0);});
});
