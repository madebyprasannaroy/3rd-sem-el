import type { Field } from "@/repositories/scans";
import { extractFieldsFromText } from "@/core/labelParser";
import { canonicalizeFieldKey } from "@/core/fieldCanonical";
import type { LabelEvidence } from "./types";

export const EVIDENCE_KEYS = {
  productName: ["product_name"], brand: ["brand"], batch: ["batch_number", "batch", "lot_number"],
  fssai: ["fssai_number", "fssai", "fssai_license"], netQuantity: ["net_quantity", "net_weight"],
  mrp: ["mrp"], taxes: ["taxes"], manufacture: ["manufacture_date", "date_of_manufacture"],
  expiry: ["expiry_date", "best_before"], manufacturer: ["manufacturer", "packer", "importer_name"],
  address: ["address", "manufacturer_address", "packer_address", "importer_address"], contact: ["customer_care", "contact"],
  ingredients: ["ingredients"], sugar: ["sugar_per_100g", "total_sugar_g", "total_sugars", "sugar"],
  addedSugar: ["added_sugar_g", "added_sugar", "added_sugars"], sodium: ["sodium_per_100g", "sodium_mg", "sodium"],
  saturatedFat: ["saturated_fat_g", "saturated_fat"], transFat: ["trans_fat_g", "trans_fat"],
  servingSize: ["serving_size"], countryOfOrigin: ["country_of_origin"], unitSalePrice: ["unit_sale_price"],
  barcode: ["barcode"], qrCode: ["qr_code_data"], allergens: ["allergens"], vegNonVeg: ["veg_non_veg"],
  energy: ["energy_kcal"], protein: ["protein_g"], carbohydrates: ["carbohydrates_g"], totalFat: ["total_fat_g"], fiber: ["dietary_fiber_g"],
} as const;

export function readEvidence(fields: Field[], title = ""): { text: string; evidence: LabelEvidence } {
  const chunks = fields.filter(f => /ocr_text/.test(f.key)).sort((a,b) => a.key.localeCompare(b.key));
  const text = chunks.map((f,i) => `${i && f.key.split("_ocr_text")[0] !== chunks[i-1].key.split("_ocr_text")[0] ? "\n" : ""}${f.value ?? ""}`).join("");
  const normalized = text.replace(/\*\*/g, "").replace(/\|/g, " ");
  const panelText=chunks.map((f,i)=>`${!i||f.key.split("_ocr_text")[0]!==chunks[i-1].key.split("_ocr_text")[0]?`\n--- ${f.key.split("_ocr_text")[0].toUpperCase()} ---\n`:""}${f.value??""}`).join("").replace(/\*\*/g,"").replace(/\|/g," ");
  const inferred = extractFieldsFromText(panelText, 0).fields;
  const values = new Map<string,string>();
  for (const f of [...inferred, ...fields.filter(f => !/ocr_text|^review_/.test(f.key))]) {
    if (f.value != null) {
      const key=canonicalizeFieldKey(f.key).toLowerCase();
      const unit=f.unit || (/^\d+(?:\.\d+)?$/.test(f.value.trim()) ? key.endsWith("_mg") ? "mg" : key.endsWith("_g") ? "g" : key==="energy_kcal" ? "kcal" : "" : "");
      values.set(key,`${f.value}${unit && !f.value.toLowerCase().endsWith(unit.toLowerCase()) ? ` ${unit}` : ""}`);
    }
  }
  const evidence = Object.fromEntries(Object.entries(EVIDENCE_KEYS).map(([key,aliases]) => [key,aliases.map(k=>values.get(canonicalizeFieldKey(k).toLowerCase())).find(Boolean) ?? ""])) as unknown as LabelEvidence;
  const fallback = (key: keyof LabelEvidence, regex: RegExp) => { if (!evidence[key]) Object.assign(evidence,{[key]:normalized.match(regex)?.[1]?.trim() ?? ""}); };
  fallback("ingredients", /\bingredients\s*[:\-]\s*([^\n]+(?:\n(?!\s*(?:nutrition|per\s|MRP|net\s|FSSAI|storage|allergen|manufactur))[a-z ,()\-]+)?)/i);
  fallback("fssai", /\bFSSAI(?:\s*(?:licen[cs]e|lic\.?|no\.?|number))*\s*[:#\-]?\s*([0-9][0-9 \-]{8,22})/i);
  fallback("mrp", /\bM\.?R\.?P\.?(?:\s*\([^\n)]*\))?\s*[:\-]?\s*(?:Rs\.?|INR|₹)?\s*([\d,.]+)/i);
  fallback("netQuantity", /\bnet\s*(?:quantity|qty\.?|weight|wt\.?)\s*[:\-]?\s*([\d.,]+\s*(?:kg|mg|g|ml|litres?|liters?|l))\b/i);
  fallback("contact", /\b(?:customer\s*care|consumer\s*care|helpline|contact)\s*[:\-]?\s*([^\n]+)/i);
  fallback("productName", /product\s*name\s*[:\-]\s*([^\n]+)/i);
  fallback("brand", /\bbrand\s*[:\-]\s*([^\n]+)/i);
  fallback("manufacture", /\b(?:mfg\.?|manufactured|packed|PKD)(?:\s*(?:on|date))?\s*[:\-]?\s*((?:\d{1,4}[/.\-]){1,2}\d{2,4})/i);
  fallback("expiry", /\b(?:best\s*before|expiry|expires|use\s*by|exp\.?)(?:\s*(?:date|on))?\s*[:\-]?\s*([^\n]+)/i);
  fallback("manufacturer", /\b(?:manufactured|packed|imported)\s*by\s*[:\-]?\s*([^\n]+)/i);
  fallback("address", /\baddress\s*[:\-]\s*([^\n]+)/i);
  fallback("taxes", /((?:incl(?:usive|uding)?\.?)[ \t]+(?:of[ \t]+)?all[ \t]+taxes)/i);
  fallback("countryOfOrigin", /(?:country\s*of\s*origin|made\s*in|product\s*of)\s*[:\-]?\s*([^\n]+)/i);
  fallback("qrCode", /\bQR\s*(?:code|data|URL)?\s*[:\-]\s*([^\n]+)/i);
  fallback("vegNonVeg", /\b(non[ -]?vegetarian|vegetarian|non[ -]?veg|veg)\b/i);
  fallback("servingSize", /\bserv(?:ing|e)\s*size\s*[:\-]?\s*(\d+(?:\.\d+)?\s*(?:g|ml))/i);
  const qty = normalized.match(/\bnet\s*(?:quantity|qty\.?|weight|wt\.?|content)\s*[:\-]?\s*([^\n]+)/i)?.[1]?.trim();
  if (qty && /\b(?:approx(?:imately|imate)?|minimum|min|when packed|about|around|nearly|roughly)\b/i.test(qty)) evidence.netQuantity=qty;
  const explicitName=fields.find(f=>canonicalizeFieldKey(f.key).toLowerCase()==="product_name")?.value;
  const printedName=normalized.match(/product\s*name\s*[:\-]\s*([^\n]+)/i)?.[1]?.trim();
  evidence.productName=explicitName||printedName||title||(chunks.some(f=>f.key.startsWith("front_"))?evidence.productName:"");
  evidence.fssai=evidence.fssai.replace(/[ -]/g, "");
  evidence.mrp=evidence.mrp.replace(/\s*\(incl[^)]*\)/i, "").replace(/^(?:₹|Rs\.?|INR)\s*/i, "").trim();
  const per100g=/per\s*100\s*(?:g|gm)\b/i.test(normalized), per100ml=/per\s*100\s*ml\b/i.test(normalized), serving=/per\s*serv(?:ing|e)/i.test(normalized);
  evidence.basis=Number(per100g)+Number(per100ml)+Number(serving)>1 ? "unknown" : per100g ? "100g" : per100ml ? "100ml" : serving ? "serving" : values.has("sugar_per_100g")||values.has("sodium_per_100g") ? "100g" : "unknown";
  const declaredBasis=values.get("nutrition_basis");if(["100g","100ml","serving"].includes(declaredBasis??""))evidence.basis=declaredBasis as LabelEvidence["basis"];
  for (const key of Object.keys(evidence) as (keyof LabelEvidence)[]) {
    const reviewed=fields.find(f=>f.key===`review_${key}`);
    if (reviewed && key!=="basis") Object.assign(evidence,{[key]:reviewed.value??""});
    else if(reviewed && ["unknown","100g","100ml","serving"].includes(reviewed.value??"")) evidence.basis=reviewed.value as LabelEvidence["basis"];
  }
  return { text, evidence };
}
