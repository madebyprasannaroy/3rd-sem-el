import { describe,it,expect } from "vitest";
import { readEvidence } from "./evidence";
import { inspectEvidence,labelDate,expiryDate } from "./inspection";
import { nutritionAnalysis,compareReference } from "./analysis";
import { answerLabelQuestion,nutritionComparison } from "./labelTools";
import type { Field } from "@/repositories/scans";
const field=(key:string,value:string,unit:string|null=null):Field=>({id:key,key,value,unit,confidence:null,status:"uncertain"});
const parse=(text:string)=>readEvidence([field("declaration_ocr_text_0001",text)]).evidence;
describe("reference parity integration",()=>{
  it("retains prohibited quantity qualifiers and separates MRP from unit price",()=>{
    const e=parse("Net Weight: Approx 250 g when packed\nMRP Rs. 40 inclusive of all taxes\nUSP: Rs. 0.16 per g");
    expect(e.netQuantity).toContain("Approx");expect(e.mrp).toBe("40");expect(e.unitSalePrice).toContain("0.16");
    expect(inspectEvidence(e,true).findings.find(f=>f.ruleId==="LM-PC-R6-NETQTY")?.status).toBe("FAIL");
  });
  it("preserves sodium g instead of relabeling it mg",()=>{
    const e=parse("Nutrition per 100 g\nSodium 0.4 g\nTotal Sugars 10 g\nAdded Sugars 5 g");
    expect(nutritionAnalysis(e).sodium).toBe(400);expect(e.sugar).toBe("10 g");expect(e.addedSugar).toBe("5 g");
  });
  it("supports reference aliases and explicit corrections without duplicate units",()=>{
    const e=readEvidence([field("carbohydrate_g","40","g"),field("saturated_fat_g","1 g","g"),field("ean13","8901491101813"),field("review_countryOfOrigin","India")]).evidence;
    expect(e.carbohydrates).toBe("40 g");expect(e.saturatedFat).toBe("1 g");expect(e.barcode).toBe("8901491101813");expect(e.countryOfOrigin).toBe("India");
  });
  it("does not invent a product name from back-panel declarations",()=>{expect(parse("MRP 40\nFSSAI: 10012345678901").productName).toBe("");});
  it("rejects impossible dates and detects chronology",()=>{
    expect(labelDate("31/02/2026")).toBeNull();expect(labelDate("00/01/2026")).toBeNull();expect(expiryDate("1 month from manufacture","31/01/2026")?.toISOString()).toContain("2026-02-28");expect(labelDate("02/2026",true)?.toISOString()).toContain("2026-02-28");expect(labelDate("2026-02-01")).not.toBeNull();
    const e={...readEvidence([]).evidence,manufacture:"01/2027",expiry:"01/2026"};
    const ids=inspectEvidence(e,true,"",new Date("2026-12-02T12:00:00Z")).findings.filter(f=>f.status==="FAIL").map(f=>f.ruleId);
    expect(ids).toContain("DATE-FUTURE");expect(ids).toContain("DATE-ORDER");expect(ids).toContain("DATE-EXPIRED");
  });
  it("keeps all unconfirmed failures as review signals",()=>{expect(inspectEvidence(readEvidence([]).evidence).summary.failed).toBe(0);});
  it("detects conflicting prices including comma thousands without confusing USP",()=>{
    const e={...readEvidence([]).evidence,mrp:"1000",taxes:"Inclusive of all taxes"};
    const report=inspectEvidence(e,true,"MRP Rs. 1,000.00\nOld MRP Rs. 1,200.00\nUSP Rs. 2 per g");
    expect(report.findings.find(f=>f.ruleId==="LM-PC-R6-MRP")?.status).toBe("FAIL");
  });
  it("suppresses a score when serving normalization produces impossible quantities",()=>{
    const e={...readEvidence([]).evidence,ingredients:"Oats",basis:"serving" as const,servingSize:"10 g",sugar:"20 g",sodium:"10 mg",saturatedFat:"1 g",transFat:"0 g"};
    expect(nutritionAnalysis(e).grade).toBeNull();expect(nutritionComparison(e)).toBeNull();
  });
  it("grounds answers in the captured declaration and preserves unknown allergen status",()=>{
    const e={...readEvidence([]).evidence,sugar:"8 g",basis:"100g" as const};
    expect(answerLabelQuestion("Sugar in teaspoons?",e).answer).toContain("2.0 teaspoons");
    expect(answerLabelQuestion("Any allergens?",e).answer).toContain("Do not infer");
  });
  it("checks published barcode, emblem and formulation alongside exact batch checks",()=>{
    const e={...readEvidence([]).evidence,productName:"Oats",brand:"Example",batch:"KA123",fssai:"10012345678901",netQuantity:"100 g",barcode:"8901491101814",vegNonVeg:"non veg",carbohydrates:"10 g"};
    const result=compareReference(e,"Karnataka",[{id:"r",product_name:"Oats",brand:"Example",fssai:e.fssai,net_quantity:"100 g",batch_prefix:"KA",authorized_states:["Karnataka"],golden:{barcode:"8901491101813",veg_non_veg:"veg",carbohydrates_g:"60 g"}}]);
    expect(result.notes.join(" ")).toContain("INVALID_BARCODE_CHECKSUM");expect(result.notes.join(" ")).toContain("VEG_EMBLEM_MISMATCH");expect(result.notes.join(" ")).toContain("CARBOHYDRATE_DISCREPANCY");
  });
});
