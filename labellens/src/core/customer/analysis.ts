import type { AuditRule, LabelEvidence, ManufacturerReference } from "./types";
import { validLabelDate } from "./inspection";
import { verifyBarcode, verifyBrandName, verifyGoldenFields, type MasterTemplate } from "@/core/antiCounterfeit";
import { evidenceFields } from "./inspection";
import { batchMatchesFormat } from "@/core/manufacturer";

export function metrologyAudit(e: LabelEvidence, confirmed: boolean): AuditRule[] {
  const rule = (name: string, value: string, valid: boolean, note: string): AuditRule => ({ name, value: value || "Not legible / not captured", status: valid ? "COMPLIANT" : confirmed ? "VIOLATION" : "WARNING", note: valid ? "Declaration detected; check against source label." : note });
  return [
    rule("MRP inclusive of all taxes", [e.mrp, e.taxes].filter(Boolean).join(" · "), /^(?:₹|Rs\.?|INR)?\s*\d+(?:[,.]\d+)*\s*(?:INR)?$/i.test(e.mrp) && Number(e.mrp.replace(/[^\d.]/g,"")) > 0 && /incl.*all\s+taxes/i.test(e.taxes), "Capture the MRP amount and explicit inclusive-of-all-taxes declaration."),
    rule("Net quantity / weight", e.netQuantity, /^\d+(?:\.\d+)?\s*(?:g|gm|gms|kg|ml|l|ltr|litre|cm|m|count|pieces?|pcs?|nos?)$/i.test(e.netQuantity) && parseFloat(e.netQuantity) > 0, "Expected a positive quantity in g, kg, ml or L."),
    rule("Manufacture / pack date", e.manufacture, validLabelDate(e.manufacture), "Manufacture or pack date was not readable; inspect the date panel."),
    rule("Best before / use by / expiry", e.expiry, /\d/.test(e.expiry), "A readable date or relative shelf-life statement is needed; date presence does not establish freshness."),
    rule("FSSAI licence / registration", e.fssai, /^\d{14}$/.test(e.fssai), "Expected 14 digits. This is a food-label format check, not licence validation."),
    rule("Manufacturer / packer name", e.manufacturer, e.manufacturer.trim().length >= 3, "Capture the manufacturer/packer declaration."),
    rule("Manufacturer / packer address", e.address, e.address.trim().length >= 10, "A complete, readable address needs manual verification."),
    rule("Customer care contact", e.contact, /[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?\d[\d ()-]{6,}\d)/i.test(e.contact), "A readable customer-care phone number or email was not detected."),
  ];
}

const SUGAR_ALIASES = ["glucose", "glucose syrup", "high fructose corn syrup", "maltose", "rice syrup", "honey", "molasses", "agave", "fruit juice concentrate","sucrose", "dextrose", "maltodextrin", "liquid glucose", "invert sugar", "fructose", "corn syrup", "jaggery", "cane sugar", "sugar"];
const ADDITIVES = ["flavour enhancer", "flavor enhancer", "preservative", "colour", "color", "hydrolysed", "hydrolyzed", "627", "631", "621", "211", "250", "951", "950","maltodextrin", "emulsifier", "artificial flavour", "artificial flavor", "hydrogenated", "acesulfame", "sucralose", "aspartame", "stabilizer", "stabiliser"];
export function nutrient(value: string, kind: "g" | "mg"): number | null {
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(mg|g)$/i);
  if (!match) return null;
  const n = Number(match[1]);
  return kind === "mg" ? n * (match[2].toLowerCase() === "g" ? 1000 : 1) : n / (match[2].toLowerCase() === "mg" ? 1000 : 1);
}
export function nutritionAnalysis(e: LabelEvidence) {
  const ingredients = e.ingredients.toLowerCase();
  const aliases = SUGAR_ALIASES.filter(alias => new RegExp(`\\b${alias}\\b`, "i").test(ingredients));
  const additives = ADDITIVES.filter(alias => new RegExp(`\\b${alias}\\b`, "i").test(ingredients));
  const added = nutrient(e.addedSugar, "g"), total = nutrient(e.sugar, "g"), sodium = nutrient(e.sodium, "mg"), saturated = nutrient(e.saturatedFat, "g"), trans = nutrient(e.transFat, "g");
  const serving = e.servingSize.match(/^(\d+(?:\.\d+)?)\s*(g|ml)$/i);
  const factor = e.basis === "100g" || e.basis === "100ml" ? 1 : e.basis === "serving" && serving && Number(serving[1]) > 0 ? 100 / Number(serving[1]) : null;
  const invalid = (total != null && total > 100) || (added != null && added > 100) || (added != null && total != null && added > total) || (trans != null && trans > 100) || (saturated != null && saturated > 100);
  const normalizedInvalid = factor != null && ((total != null && total * factor > 100) || (saturated != null && saturated * factor > 100) || (trans != null && trans * factor > 100) || (sodium != null && sodium * factor > 100000));
  let grade: "A" | "B" | "C" | "D" | "E" | null = null;
  let explanation = "Not enough consistent label data to rate this product. Confirm the nutrition basis, total sugar, sodium, saturated fat, trans fat and ingredients before using the demo score.";
  if (!invalid && !normalizedInvalid && factor != null && total != null && sodium != null && saturated != null && trans != null && ingredients.trim()) {
    const sugar100 = total * factor, sodium100 = sodium * factor, sat100 = saturated * factor, trans100 = trans * factor;
    grade = sugar100 > 22.5 || sodium100 > 600 || sat100 > 5 || trans100 > 0.1 ? "D" : sugar100 > 5 || sodium100 > 120 || sat100 > 1.5 ? "C" : aliases.length || additives.length || ingredients.split(",").length > 3 ? "B" : "A";
    if ((added != null && added * factor >= 25) || additives.length >= 3) grade = "E";
    explanation = `Demo grade ${grade}: total sugar ${sugar100.toFixed(1)} g, sodium ${sodium100.toFixed(0)} mg and saturated fat ${sat100.toFixed(1)} g per 100 ${e.basis === "100ml" || serving?.[2] === "ml" ? "ml" : "g"}. ${additives.length ? `${additives.length} processing indicators were detected; these do not prove a NOVA classification.` : "No listed processing indicators were detected; this does not establish that the product is unprocessed."} This is a transparent label heuristic, not an official health score or dietary recommendation.`;
  }
  return { aliases, additives, added, total, sodium, saturated, trans, grade, explanation, invalid: invalid || normalizedInvalid, factor, totalTeaspoons: total == null ? null : total / 4, salt: sodium == null ? null : sodium / 400, teaspoons: added == null ? null : added / 4 };
}

const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
const weight = (v: string) => {
  const m = v.trim().match(/^(\d+(?:\.\d+)?)\s*(kg|g|ml|l)$/i);
  return m ? `${Number(m[1]) * (/^(kg|l)$/i.test(m[2]) ? 1000 : 1)}${/^(kg|g)$/i.test(m[2]) ? "g" : "ml"}` : norm(v);
};
export function compareReference(e: LabelEvidence, state: string, refs: ManufacturerReference[]) {
  if (!refs.length) return { status: "NO MANUFACTURER REFERENCE YET", notes: ["Ask the manufacturer to publish a reference for this product. This does not establish whether the product is genuine."] };
  const score=(ref:ManufacturerReference)=>(e.productName&&norm(e.productName)===norm(ref.product_name)?4:0)+(e.brand&&norm(e.brand)===norm(ref.brand)?2:0)+(e.fssai&&e.fssai===ref.fssai?4:0)+(e.batch&&e.batch.toUpperCase().startsWith(ref.batch_prefix.toUpperCase())?3:0)+(ref.dispatch?.registered?6:0);
  const ranked=[...refs].sort((a,b)=>score(b)-score(a));
  if (ranked.length>1&&score(ranked[0])===score(ranked[1])) return { status: "REFERENCE REVIEW REQUIRED", notes: ["Several references match equally. Confirm product, brand, FSSAI and batch to select one unambiguous reference."] };
  const ref = ranked[0];
  const pairs = [["Product", e.productName, ref.product_name], ["Brand", e.brand, ref.brand], ["FSSAI", e.fssai, ref.fssai], ["Net quantity", weight(e.netQuantity), weight(ref.net_quantity)]];
  const missing = pairs.filter(([,actual,expected]) => !actual || !expected).map(([key]) => `${key} is missing on the scan or reference.`);
  const mismatches = pairs.filter(([,actual,expected]) => actual && expected && norm(actual) !== norm(expected)).map(([key]) => `${key} differs from the manufacturer reference.`);
  const template:MasterTemplate={id:ref.id,brand_name:ref.brand,product_name:ref.product_name,expected_fssai_license:ref.fssai,official_barcode:ref.golden?.barcode,golden_extracted_fields:ref.golden??{}};
  const flags=[verifyBarcode(e.barcode,template),verifyBrandName(e.brand,template),...verifyGoldenFields(evidenceFields(e),template)].filter(flag=>flag!=null);
  mismatches.push(...flags.map(flag=>`${flag.code}: ${flag.description}`));
  const destinations=ref.dispatch?.registered?ref.dispatch.authorized_states:ref.authorized_states;
  if (!e.batch || !ref.batch_prefix || !state || !destinations.length) missing.push("Batch prefix or authorized state information is incomplete.");
  if (e.batch && ref.batch_prefix && !e.batch.toUpperCase().startsWith(ref.batch_prefix.toUpperCase())) mismatches.push("Batch prefix does not match the reference.");
  if(e.batch&&ref.batch_format&&!batchMatchesFormat(e.batch,ref.batch_format))mismatches.push("Batch number does not match the manufacturer's declared format.");
  if(e.batch&&ref.dispatch?.registry_active&&!ref.dispatch.registered)mismatches.push("Exact batch number is not in the manufacturer's dispatch registry; a prefix match is insufficient.");
  if(ref.dispatch?.registered&&ref.dispatch.status==="RECALLED")mismatches.push("This registered batch is recalled.");
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  if(ref.dispatch?.registered&&ref.dispatch.expiry_date&&ref.dispatch.expiry_date<today)mismatches.push("The registered batch expiry / best-before date has passed.");
  if(ref.mrp){const actual=e.mrp.replace(/^(?:INR|Rs\.?|₹)\s*/i,"").replace(/\s*INR$/i,"").replaceAll(",","").trim();if(!/^\d+(?:\.\d{1,2})?$/.test(actual))missing.push("A readable MRP is required to compare the official price.");else if(Number(actual)!==Number(ref.mrp))mismatches.push("MRP differs from the manufacturer's official reference.");}
  if (state && destinations.length && !destinations.includes(state) && (!ref.dispatch?.registry_active||ref.dispatch.registered)) mismatches.push(`Batch reference is not authorized for ${state}.`);
  if (mismatches.length) return { status: "STATE DIVERSION / SUSPECTED FAKE", notes: [...mismatches, "A reference mismatch is an alert, not proof of counterfeiting. Check the original label and contact the manufacturer."] };
  if (missing.length) return { status: "REFERENCE REVIEW REQUIRED", notes: missing };
  return { status: "VERIFIED ORIGINAL", notes: [ref.dispatch?.registered?`Label attributes match the published reference and exact registered batch (${ref.dispatch.status?.replaceAll("_"," ")}).`:"Label attributes match the published manufacturer reference and its authorized state list.", "Reference match only: this is not independent physical authentication or an FSSAI registry check."] };
}
