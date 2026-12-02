import { runLegalMetrologyChecks, type FieldInput, type RuleFinding } from "@/core/rules/legalMetrologyOffline";
import { validateGs1BarcodeChecksum, parseQrPayload } from "@/core/fieldCanonical";
import type { LabelEvidence } from "./types";
import { EVIDENCE_KEYS } from "./evidence";

/** Calendar validation, including month-only and named-month Indian declarations. */
export function labelDate(value: string, endOfMonth=false): Date | null {
  const v=value.trim(); let year:number,month:number,day:number;
  let m=v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if(m){year=+m[1];month=+m[2];day=+m[3];if(!day)return null;}
  else if((m=v.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/))){day=+m[1];month=+m[2];year=+m[3];if(!day)return null;}
  else if((m=v.match(/^(\d{1,2})[/.\-](\d{2}|\d{4})$/))){month=+m[1];year=+m[2];day=0;}
  else if((m=v.match(/^(jan\w*|feb\w*|mar\w*|apr\w*|may|jun\w*|jul\w*|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*)[ ,.-]+(\d{2}|\d{4})$/i))){month=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(m[1].slice(0,3).toLowerCase())+1;year=+m[2];day=0;}
  else return null;
  if(year<100)year+=2000;
  if(month<1||month>12||year<1900||year>2199)return null;
  if(!day)day=endOfMonth?new Date(Date.UTC(year,month,0)).getUTCDate():1;
  const date=new Date(Date.UTC(year,month-1,day));
  return date.getUTCFullYear()===year&&date.getUTCMonth()===month-1&&date.getUTCDate()===day?date:null;
}
export function expiryDate(value:string,manufacture:string):Date|null {
  const absolute=labelDate(value,true);if(absolute)return absolute;
  const relative=value.match(/^(\d+)\s*(days?|months?|years?)\s*(?:from|after)\s*(?:mfg|manufacture|manufacturing|packing|packaging|DOM)/i);
  const start=labelDate(manufacture,true);if(!relative||!start)return null;
  const amount=Number(relative[1]);if(!Number.isSafeInteger(amount)||amount>36500)return null;
  if(/^day/i.test(relative[2])){start.setUTCDate(start.getUTCDate()+amount);return start;}
  const day=start.getUTCDate();start.setUTCDate(1);start.setUTCMonth(start.getUTCMonth()+amount*(/^year/i.test(relative[2])?12:1));
  start.setUTCDate(Math.min(day,new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate()));return start;
}
export const validLabelDate=(value:string)=>labelDate(value)!==null;

export function evidenceFields(e: LabelEvidence, confirmed=false): FieldInput[] {
  return Object.entries(EVIDENCE_KEYS).map(([key,aliases])=>({key:aliases[0],value:e[key as keyof LabelEvidence]||null,confidence:confirmed?1:0,status:confirmed?"ok":"uncertain"}));
}

export function inspectEvidence(e:LabelEvidence,confirmed=false,rawText="",now=new Date()) {
  const fields=evidenceFields(e,confirmed);
  fields.push({key:"manufacturer_address",value:[e.manufacturer,e.address].filter(Boolean).join(", "),confidence:confirmed?1:0});
  fields.push({key:"taxes",value:e.taxes});
  const report=runLegalMetrologyChecks(fields,rawText);
  const add=(id:string,title:string,value:string|undefined,valid:boolean,reason:string,reviewOnly=false)=>report.findings.push({ruleId:id,ruleTitle:title,legalSource:"Label declaration / preliminary format check",checkedValue:value,status:valid?confirmed?"PASS":"NEEDS_REVIEW":reviewOnly||!confirmed?"NEEDS_REVIEW":"FAIL",reason});
  add("FOOD-FSSAI","FSSAI licence format",e.fssai,/^[12]\d{13}$/.test(e.fssai),"Expected 14 digits starting with 1 or 2. Format does not verify a live licence.");
  add("FOOD-BATCH","Batch / lot traceability",e.batch,Boolean(e.batch.trim()),"A legible batch or lot is needed for traceability.");
  add("LM-ORIGIN","Country of origin / import declaration",e.countryOfOrigin,Boolean(e.countryOfOrigin?.trim()),"Verify applicability for imported goods; origin cannot be established from a barcode prefix.",true);
  add("FOOD-VEG","Vegetarian / non-vegetarian declaration",e.vegNonVeg,Boolean(e.vegNonVeg),"Text detection cannot verify the printed emblem, shape, size or colour. Inspect the source image.",true);
  add("FOOD-NUTRITION","Nutrition panel completeness",e.basis,[e.energy,e.protein,e.carbohydrates,e.totalFat,e.sugar,e.addedSugar,e.saturatedFat,e.transFat,e.sodium].every(Boolean)&&e.basis!=="unknown","Check energy, protein, carbohydrates, total/added sugar, total/saturated/trans fat, sodium and nutrition basis; product exemptions require review.",true);
  add("FOOD-ALLERGEN","Ingredients and allergen declaration",e.allergens,Boolean(e.ingredients&&e.allergens),"Check ingredients and applicable allergens on the original label; absence from OCR does not establish allergen absence.",true);
  const mfg=labelDate(e.manufacture),exp=expiryDate(e.expiry,e.manufacture);
  if(e.manufacture)add("DATE-CALENDAR","Manufacture date validity",e.manufacture,Boolean(mfg),"Expected a valid calendar date or month and year.");
  if(mfg&&mfg>now)add("DATE-FUTURE","Manufacture date is in the future",e.manufacture,false,"Confirm the date panel and OCR; manufacture is after today.");
  if(exp&&exp<new Date(now.toISOString().slice(0,10)))add("DATE-EXPIRED","Declared expiry / best-before has passed",e.expiry,false,"The printed date has passed. Best-before and use-by have different meanings; inspect before taking action.");
  if(mfg&&exp&&exp<mfg)add("DATE-ORDER","Expiry precedes manufacture",e.expiry,false,"The date sequence is inconsistent.");
  if(e.barcode){const barcode=validateGs1BarcodeChecksum(e.barcode);add("GS1-CHECKSUM","EAN / UPC check digit",e.barcode,barcode.valid,"Checksum checks digit integrity only; it does not authenticate a product.");}
  if(e.qrCode){const qr=parseQrPayload(e.qrCode);add("QR-DOMAIN","QR payload / destination",e.qrCode,qr.isUrl,qr.domain?`Destination: ${qr.domain}. Compare with the manufacturer's official domain; no link is opened automatically.`:"Non-URL payload; inspect manually.",true);}
  // Unconfirmed OCR failures are review signals, never a statutory verdict.
  if(!confirmed)for(const f of report.findings)if(f.status!=="NOT_APPLICABLE")f.status="NEEDS_REVIEW";
  report.summary={total:report.findings.length,passed:report.findings.filter(f=>f.status==="PASS").length,failed:report.findings.filter(f=>f.status==="FAIL").length,needsReview:report.findings.filter(f=>f.status==="NEEDS_REVIEW").length,notApplicable:report.findings.filter(f=>f.status==="NOT_APPLICABLE").length};
  return report;
}

export function findingStatus(f:RuleFinding){return f.status==="PASS"?"COMPLIANT":f.status==="FAIL"?"VIOLATION":"WARNING";}
