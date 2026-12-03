import { describe,it,expect } from "vitest";
import { readEvidence } from "./evidence";
import { compareReference,metrologyAudit,nutritionAnalysis,nutrient } from "./analysis";
import { ComplaintInput } from "./validation";
import type { LabelEvidence,ManufacturerReference } from "./types";
const empty=()=>readEvidence([]).evidence;
const complete=():LabelEvidence=>({...empty(),productName:"Plain Oats",brand:"Example",batch:"KA123",fssai:"10012345678901",netQuantity:"100 g",mrp:"50",taxes:"Inclusive of all taxes",manufacture:"01/2026",expiry:"12 months from manufacture",manufacturer:"Example Foods",address:"Example Road, Bengaluru 560001",contact:"care@example.test",ingredients:"Oats",sugar:"1 g",addedSugar:"0 g",sodium:"10 mg",saturatedFat:"0.5 g",transFat:"0 g",basis:"100g"});
const ref:ManufacturerReference={id:"ref",product_name:"Plain Oats",brand:"Example",fssai:"10012345678901",net_quantity:"0.1 kg",batch_prefix:"KA",authorized_states:["Karnataka"]};
describe("declaration evidence",()=>{
  it("does not turn incomplete OCR into a violation before confirmation",()=>{expect(metrologyAudit(empty(),false).every(r=>r.status==="WARNING")).toBe(true);});
  it("flags confirmed missing declarations and checks all supplied declarations",()=>{expect(metrologyAudit(empty(),true).every(r=>r.status==="VIOLATION")).toBe(true);expect(metrologyAudit(complete(),true).every(r=>r.status==="COMPLIANT")).toBe(true);});
  it("requires a real 14-digit format rather than merely finding digits",()=>{const e={...complete(),fssai:"12345x78901234"};expect(metrologyAudit(e,true).find(r=>r.name.includes("FSSAI"))?.status).toBe("VIOLATION");});
  it("joins OCR chunks losslessly and prefers saved review values",()=>{
    const field=(key:string,value:string)=>({id:key,key,value,unit:null,confidence:null,status:"uncertain"});
    const result=readEvidence([field("front_ocr_text_0001","MRP: 50\nFSSAI: 10012345678901\n"),field("front_ocr_text_0002","Net weight: 100 g\n"),field("review_brand","Saved brand")]);
    expect(result.evidence.mrp).toBe("50");expect(result.evidence.fssai).toBe("10012345678901");expect(result.evidence.netQuantity).toBe("100 g");expect(result.evidence.brand).toBe("Saved brand");
  });
  it("does not infer a nutrition column when both serving and 100g columns exist",()=>{expect(readEvidence([{id:"raw",key:"nutrition_ocr_text_0001",value:"Nutrition per 100 g / per serving\nTotal sugars 20 g 6 g",unit:null,confidence:null,status:"uncertain"}]).evidence.basis).toBe("unknown");});
});
describe("nutrition transparency",()=>{
  it("never invents sugar grams from alias names",()=>{const n=nutritionAnalysis({...empty(),ingredients:"Dextrose, sucrose, liquid glucose, maltodextrin"});expect(n.aliases).toContain("dextrose");expect(n.added).toBeNull();expect(n.teaspoons).toBeNull();expect(n.grade).toBeNull();});
  it("uses declared added sugar once despite several aliases",()=>{const n=nutritionAnalysis({...complete(),ingredients:"Sucrose, dextrose, sugar",addedSugar:"12 g",sugar:"20 g"});expect(n.added).toBe(12);expect(n.teaspoons).toBe(3);});
  it("converts sodium units and salt equivalent",()=>{expect(nutrient("0.4 g","mg")).toBe(400);expect(nutritionAnalysis({...complete(),sodium:"400 mg"}).salt).toBe(1);});
  it("refuses to grade missing, inconsistent or ambiguous nutrition",()=>{expect(nutritionAnalysis({...complete(),basis:"unknown"}).grade).toBeNull();expect(nutritionAnalysis({...complete(),sodium:""}).grade).toBeNull();expect(nutritionAnalysis({...complete(),addedSugar:"30 g",sugar:"20 g"}).grade).toBeNull();});
  it("normalizes a known serving for scoring without altering displayed grams",()=>{const n=nutritionAnalysis({...complete(),sugar:"10 g",addedSugar:"8 g",sodium:"100 mg",basis:"serving",servingSize:"25 g"});expect(n.grade).toBe("E");expect(n.added).toBe(8);});
  it("computes grades A through E deterministically",()=>{expect(nutritionAnalysis(complete()).grade).toBe("A");expect(nutritionAnalysis({...complete(),ingredients:"Oats, water, sugar"}).grade).toBe("B");expect(nutritionAnalysis({...complete(),sugar:"10 g"}).grade).toBe("C");expect(nutritionAnalysis({...complete(),sodium:"700 mg"}).grade).toBe("D");expect(nutritionAnalysis({...complete(),sugar:"30 g",addedSugar:"26 g"}).grade).toBe("E");});
});
describe("manufacturer reference comparison",()=>{
  it("normalizes units and checks authorized state independent of the batch format",()=>{expect(compareReference(complete(),"Karnataka",[ref]).status).toBe("VERIFIED ORIGINAL");expect(compareReference(complete(),"Maharashtra",[ref]).status).toContain("STATE DIVERSION");expect(compareReference({...complete(),batch:"MH123"},"Karnataka",[ref]).status).toBe("VERIFIED ORIGINAL");});
  it("does not verify incomplete, ambiguous or absent references",()=>{expect(compareReference(empty(),"Karnataka",[ref]).status).not.toBe("VERIFIED ORIGINAL");expect(compareReference(complete(),"Karnataka",[ref,ref]).status).toContain("REVIEW");expect(compareReference(complete(),"Karnataka",[]).status).toContain("NO MANUFACTURER");});
});
it("validates complaint fields, categories and linked scan identifiers",()=>{expect(ComplaintInput.safeParse({productName:"Product",brand:"Brand",state:"Karnataka",city:"Bengaluru",category:"Suspected Counterfeit / Fake",description:"A description of the observed issue.",requestId:"11111111-1111-4111-8111-111111111111"}).success).toBe(true);expect(ComplaintInput.safeParse({state:"Unknown",description:"short"}).success).toBe(false);});
