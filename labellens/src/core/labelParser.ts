import { validateGs1BarcodeChecksum } from "./fieldCanonical";

interface ParsedField {
  key: string;
  value: string | null;
  unit: string | null;
  confidence: number;
  status: "ok" | "uncertain" | "missing";
  panel_source: "front" | "ingredients" | "nutrition" | "declaration" | "unknown";
}

const BRAND_RULES: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\bLAY'?S\b|laysindia|lays\.com/i, canonical: "Lay's" },
  { pattern: /\bKURKURE\b/i, canonical: "Kurkure" },
  { pattern: /\bBRITANNIA\b/i, canonical: "Britannia" },
  { pattern: /\bPARLE\b/i, canonical: "Parle" },
  { pattern: /\bHALDIRAM'?S?\b/i, canonical: "Haldiram's" },
  { pattern: /\bSUNFEAST\b/i, canonical: "Sunfeast" },
  { pattern: /\bBINGO\b/i, canonical: "Bingo" },
  { pattern: /\bMAGGI\b/i, canonical: "Maggi" },
  { pattern: /\bNESTLE\b/i, canonical: "Nestle" },
  { pattern: /\bAMUL\b/i, canonical: "Amul" },
  { pattern: /\bDABUR\b/i, canonical: "Dabur" },
  { pattern: /\bMARICO\b/i, canonical: "Marico" },
  { pattern: /\bTATA\b/i, canonical: "Tata" },
  { pattern: /\bCADBURY\b/i, canonical: "Cadbury" },
  { pattern: /\bOREO\b/i, canonical: "Oreo" },
  { pattern: /\bBIKAJI\b/i, canonical: "Bikaji" },
  { pattern: /\bITC\b/i, canonical: "ITC" },
];

const PROMO_SLOGAN_REGEX =
  /^(?:finest\s+potatoes|tasty|new\s+pack|best\s+quality|serving\s+suggestion|made\s+with|no\s+preservatives|100%\s+real|delicious|crispy|crunchy|share\s+a\s+bag|enjoy\s+the)/i;

function cleanOcrLine(raw: string): string {
  return raw
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9)]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isPromotionalNoise(line: string): boolean {
  const cleaned = cleanOcrLine(line);
  if (!cleaned || cleaned.length < 3) return true;
  if (PROMO_SLOGAN_REGEX.test(cleaned)) return true;
  if (/^(?:for\s+feedback|or\s+call|or\s+email|ingredients|allergen|nutritional|nutrition\s+info|match\s+the|to\s+know|proprietary\s+food|mrp|mfg|pkd|use\s+by|best\s+before|net\s*(?:wt|qty|weight))/i.test(cleaned)) {
    return true;
  }
  return false;
}

function splitOcrByPanel(rawText: string): {
  frontText: string;
  ingredientsText: string;
  nutritionText: string;
  declarationText: string;
  fullPackText: string;
  allText: string;
} {
  const normalized = rawText.replace(/\r\n/g, "\n");
  const buckets: Record<string, string[]> = {
    FRONT: [],
    INGREDIENTS: [],
    NUTRITION: [],
    DECLARATION: [],
    FULL_PACK: [],
  };

  let current = "FULL_PACK";
  for (const line of normalized.split("\n")) {
    const marker = line.match(/^---\s*([A-Z_]+)\s*---\s*$/);
    if (marker) {
      current = marker[1] in buckets ? marker[1] : "FULL_PACK";
      continue;
    }
    buckets[current].push(line);
  }

  return {
    frontText: buckets.FRONT.join("\n"),
    ingredientsText: buckets.INGREDIENTS.join("\n"),
    nutritionText: buckets.NUTRITION.join("\n"),
    declarationText: buckets.DECLARATION.join("\n"),
    fullPackText: buckets.FULL_PACK.join("\n"),
    allText: normalized.replace(/^---\s*[A-Z_]+\s*---\s*$/gm, ""),
  };
}

/**
 * Extracts structured fields from raw OCR text using resilient regex patterns
 * for Indian packaged food labels (Legal Metrology / FSSAI formats).
 */
export function extractFieldsFromText(
  rawText: string,
  avgConfidence: number
): {
  fields: ParsedField[];
  reviewFlags: string[];
  brand?: string | null;
  vegStatus?: "veg" | "non_veg" | "uncertain";
} {
  const sections = splitOcrByPanel(rawText);
  const text = sections.allText;
  const fields: ParsedField[] = [];
  const reviewFlags: string[] = [];

  const baseConf =
    avgConfidence <= 0 ? 0 : Math.max(0, Math.min(avgConfidence / 100, 0.95));
  const confThreshold = 0.6;

  function addField(
    key: string,
    value: string | null,
    unit: string | null,
    panel: ParsedField["panel_source"],
    overrideConf?: number
  ) {
    const conf = value ? (overrideConf ?? baseConf) : 0;
    const status: ParsedField["status"] =
      !value ? "missing" : conf < confThreshold ? "uncertain" : "ok";
    if (status === "uncertain" || status === "missing") {
      reviewFlags.push(key);
    }
    fields.push({ key, value, unit, confidence: conf, status, panel_source: panel });
  }

  // --- Brand (scan front panel first, then full text/URL hints, falling back to parent company only if absent) ---
  const detectBrandInText = (haystack: string): string | null => {
    for (const rule of BRAND_RULES) {
      if (rule.pattern.test(haystack)) return rule.canonical;
    }
    return null;
  };
  const detectedBrand =
    detectBrandInText(sections.frontText) ||
    detectBrandInText(sections.fullPackText) ||
    detectBrandInText(text) ||
    (/\bPEPSICO\b/i.test(text) ? "PepsiCo" : null);

  if (detectedBrand) {
    addField("brand", detectedBrand, null, "front");
  }

  // --- Category (Proprietary Food descriptor belongs strictly to category, single-line) ---
  const proprietaryMatch = text.match(
    /(?:PROPRIETARY\s+FOOD|FOOD\s+CATEGORY)[:\- \t]+([A-Z0-9][A-Za-z0-9 ,&().\-]{3,60})/i
  );
  if (proprietaryMatch?.[1]) {
    addField("category", cleanOcrLine(proprietaryMatch[1]), null, "front");
  }

  // --- Product / Commodity Name (strictly prioritize Front/Full-Pack brand + flavor over back-panel category) ---
  const primaryFrontSource = sections.frontText.trim() || sections.fullPackText.trim();
  const frontLines = primaryFrontSource
    .split("\n")
    .map(cleanOcrLine)
    .filter((l) => l.length >= 4 && !isPromotionalNoise(l) && (l.match(/[A-Za-z]{2,}/g) || []).length >= 1);

  const flavorMatch = primaryFrontSource.match(
    /((?:AMERICAN\s+STYLE|CLASSIC|MAGIC\s+MASALA|SPANISH|HOT\s+'?N'?\s+SWEET|CREAM\s*&\s*ONION)[A-Za-z0-9\s&'\-]{2,50})/i
  );

  let detectedProductName: string | null = null;
  if (frontLines.length > 0) {
    // Combine up to 2 clean front lines (e.g. brand/flavor + sub-descriptor like Potato Chips)
    const candidateLines = frontLines
      .filter((l) => !/^(?:potato\s+fritters|namkeen|salted\s+snacks)$/i.test(l))
      .slice(0, 2);
    const combinedFront = candidateLines.join(" ").trim();
    if (combinedFront) {
      if (
        detectedBrand &&
        !combinedFront.toLowerCase().includes(detectedBrand.toLowerCase().replace(/'/g, "")) &&
        !combinedFront.toLowerCase().includes(detectedBrand.toLowerCase())
      ) {
        detectedProductName = `${detectedBrand} ${combinedFront}`;
      } else {
        detectedProductName = combinedFront;
      }
    }
  }

  if (!detectedProductName && flavorMatch?.[1]) {
    const cleanFlavor = cleanOcrLine(flavorMatch[1]);
    detectedProductName =
      detectedBrand && !cleanFlavor.toLowerCase().includes(detectedBrand.toLowerCase())
        ? `${detectedBrand} ${cleanFlavor}`
        : cleanFlavor;
  }

  if (!detectedProductName) {
    const fallbackLines = text
      .split("\n")
      .map(cleanOcrLine)
      .filter(
        (l) =>
          l.length >= 10 &&
          (l.match(/[A-Za-z]{4,}/g) || []).length >= 2 &&
          !isPromotionalNoise(l) &&
          !/^(?:potato\s+fritters|namkeen|salted\s+snacks)$/i.test(l)
      );
    detectedProductName = fallbackLines[0] || (proprietaryMatch?.[1] ? cleanOcrLine(proprietaryMatch[1]) : null);
  }
  addField("product_name", detectedProductName, null, "front");

  // --- MRP ---
  const mrpMatch =
    text.match(
      /(?:M\.?R\.?P\.?|Maximum\s+Retail\s+Price|MARR?S|VRP|MRB)[.,:\s]*(?:Rs[.,]?|INR|₹)?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\/-)?/i
    ) ||
    text.match(/(?:Rs[.,]?|₹)\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\/-|\.)?\s*\(?\s*INCL/i) ||
    text.match(/^\s*(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d{1,2})?)(?:\s*\/-)?\s*$/im) ||
    text.match(
      /\b(\d{1,4}(?:\.\d{1,2})?)\s*(?:\/-)?\s*\(\s*INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i
    );
  if (mrpMatch) {
    const mrpVal = mrpMatch[1].replace(/,/g, "");
    const hasIncl = /INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i.test(text);
    addField(
      "mrp",
      hasIncl ? `₹${mrpVal} (incl. of all taxes)` : `₹${mrpVal}`,
      null,
      "declaration"
    );
  } else {
    addField("mrp", null, null, "declaration");
  }

  // --- Unit Sale Price (USP) ---
  const uspMatch =
    text.match(
      /(?:UNIT\s*SALE\s*PRICE|USP)[:\s]*(?:Rs[.,]?|₹)?\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER|\/)\s*(g|kg|ml|l|unit|pc)\b/i
    ) ||
    text.match(
      /(?:Rs[.,]?|₹)\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER|\/)\s*(g|kg|ml|l|unit|pc)\b/i
    );
  if (uspMatch) {
    addField(
      "unit_sale_price",
      `₹${uspMatch[1]} per ${uspMatch[2].toLowerCase()}`,
      null,
      "declaration"
    );
  }

  // --- Net Quantity / Serve Size ---
  const netQtySource = sections.frontText || sections.declarationText || text;
  const netQtyMatch =
    netQtySource.match(
      /(?:Net\s*(?:Wt|Weight|Qty|Quantity|Content)|Pack\s*<?)[.:\s]*(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?)\b/i
    ) ||
    text.match(
      /(?:Net\s*(?:Wt|Weight|Qty|Quantity|Content)|Pack\s*<?)[.:\s]*(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?)\b/i
    ) ||
    (sections.frontText || sections.declarationText).match(/\b(\d{2,4}(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l)\b/i);
  if (netQtyMatch) {
    const unit = netQtyMatch[2]
      .toLowerCase()
      .replace(/^gm$|^gms$/, "g")
      .replace(/^ltr$|^litre$/, "l")
      .replace(/^pieces?$|^pcs?$|^nos?$/, "count");
    addField("net_quantity", netQtyMatch[1], unit, "front");
  } else {
    addField("net_quantity", null, null, "front");
  }

  const serveSizeMatch = text.match(/SERVE\s*SIZE[:\s]*(\d+(?:\.\d+)?\s*(?:g|ml))/i);
  if (serveSizeMatch) {
    addField("serving_size", serveSizeMatch[1], null, "nutrition");
  }

  // --- FSSAI License & Multi-Plant Unit License (N1-N5) ---
  const unitLicenseMatch = text.match(
    /(?:N[1-5]|Unit)\s*(?:Lic\.?\s*No\.?|License\s*No\.?|FSSAI)?[:\s\-]*(\d{14})/i
  );
  if (unitLicenseMatch) {
    addField("unit_fssai_license_n3", unitLicenseMatch[1], null, "declaration");
  }

  const fssaiMatch = text.match(
    /(?:FSSAI|Mkt\.?\s*Lic\.?\s*No\.?|Lic\.?\s*No\.?|License\s*No\.?)[:\s]*(\d{14})/i
  );
  if (fssaiMatch) {
    addField("fssai_license", fssaiMatch[1], null, "declaration");
  } else {
    const standalone14 = Array.from(text.matchAll(/\b(\d{14})\b/g))
      .map((m) => m[1])
      .find((num) => num !== unitLicenseMatch?.[1]);
    if (standalone14) {
      addField("fssai_license", standalone14, null, "declaration");
    } else {
      addField("fssai_license", null, null, "declaration");
    }
  }

  // --- Barcode (scan all 8/12/13-digit candidates, normalize O/I/S confusions, validate GS1 check digit) ---
  const textWithoutLic = text
    .replace(/(?:Lic[.,]?\s*No[.,]?|FSSAI|N[1-5]:)[^\n]*/gi, " ")
    .replace(/\b10[03]\d{10,11}\b/g, " ");

  const normalizeBarcodeChars = (raw: string) =>
    raw
      .replace(/[Oo]/g, "0")
      .replace(/[Il|]/g, "1")
      .replace(/[Ss]/g, "5")
      .replace(/\s+/g, "");

  const rawBarcodeCandidates = Array.from(
    textWithoutLic.matchAll(/(?:^|[^\dA-Za-z])([0-9OoIlSs][0-9OoIlSs ]{7,16}[0-9OoIlSs])(?=$|[^\dA-Za-z])/g)
  )
    .map((m) => normalizeBarcodeChars(m[1]))
    .filter((d) => /^\d+$/.test(d) && (d.length === 13 || d.length === 12 || d.length === 8));

  const validGs1Barcode = rawBarcodeCandidates.find((d) => validateGs1BarcodeChecksum(d).valid);
  const fallback890 = rawBarcodeCandidates.find((d) => d.length === 13 && d.startsWith("890"));
  const chosenBarcode = validGs1Barcode || fallback890 || null;
  if (chosenBarcode) {
    addField("barcode", chosenBarcode, null, "declaration");
  }

  // --- Manufacturer / Packer / Marketer Address ---
  const addressBlockMatch = text.match(
    /(PEPSICO\s+IND[^\n]*(?:\n[^\n]{4,80}){0,2}|[A-Z][A-Z0-9\s.,&\-]{4,80}(?:PVT\.?\s*LTD\.?|HOLDINGS|FOODS|INDUSTRIES)[^\n]*(?:\n[^\n]*(?:PIN|INDIA|HARYANA|BENGALURU|MUMBAI|DELHI|\d{6})[^\n]*)?|\b[A-Z]{4,}\s*-\s*\d{6}[^\n]*)/i
  );
  const mfgMatch = text.match(
    /\b(?:M(?:fg|ig|io)\.?|Manufactured|Packed|Marketed|Imported)\s*(?:&\s*(?:Mkt|Packed)\.?|by)?[:\s]+([^\n]{5,140}(?:\n[^\n]{5,100})?)/i
  );
  const rawMfg = mfgMatch?.[1]?.replace(/\n/g, ", ").trim();
  const rawAddr = addressBlockMatch?.[1]?.replace(/\n/g, ", ").trim();
  const mfgVal =
    (rawAddr && rawAddr.length >= (rawMfg?.length || 0) ? rawAddr : rawMfg) ||
    rawAddr ||
    rawMfg ||
    null;
  addField("manufacturer_address", mfgVal, null, "declaration");

  // --- Customer Care / Consumer Services ---
  const custCareParts: string[] = [];
  const phoneMatch = text.match(/\b(180\d[\s\-]?\d{2,4}[\s\-]?\d{3,5})\b/);
  const emailMatch = text.match(/\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i);
  const custLineMatch = text.match(
    /(?:Customer\s*Care|Consumer\s*(?:Care|Services|Complaints?|Helpline)|Toll\s*Free|CALL\s+US\s+AT|FEEDBACK)[:\s@]*([^\n]{5,100})/i
  );
  if (phoneMatch) custCareParts.push(phoneMatch[1].trim());
  if (emailMatch) custCareParts.push(emailMatch[1].trim());
  if (custCareParts.length === 0 && custLineMatch) custCareParts.push(custLineMatch[1].trim());
  if (custCareParts.length > 0) {
    addField("customer_care", custCareParts.join(" | "), null, "declaration");
  }

  // --- Date of Manufacture & Use By / Best Before ---
  const dateSource = sections.declarationText || text;
  const mfdUseByPair =
    dateSource.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})\s*[&,\s]+\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/) ||
    text.match(/(\d{1,2}\/\d{1,2}\/\d{2,4})\s*[&,\s]+\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/);
  const domMatch =
    dateSource.match(
      /(?:Date\s*of\s*(?:Mfg|Manufacturing|Manufacture|Packing|Pack)|Mfg\.?\s*(?:Dt|Date)|MFD|DOM|PKD)[.:\s&A-Z]*(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|\w{3,9}\s+\d{2,4})/i
    ) ||
    text.match(
      /(?:Date\s*of\s*(?:Mfg|Manufacturing|Manufacture|Packing|Pack)|Mfg\.?\s*(?:Dt|Date)|MFD|DOM|PKD)[.:\s&A-Z]*(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|\w{3,9}\s+\d{2,4})/i
    );
  const bbMatch =
    dateSource.match(
      /(?:Best\s*Before|Exp(?:iry)?\.?\s*(?:Date)?|Use\s*By|BB)[.:\s]*(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|\d+\s*months?\s*from\s*(?:mfg|manufacture|packing|packaging|DOM))/i
    ) ||
    text.match(
      /(?:Best\s*Before|Exp(?:iry)?\.?\s*(?:Date)?|Use\s*By|BB)[.:\s]*(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|\d+\s*months?\s*from\s*(?:mfg|manufacture|packing|packaging|DOM))/i
    );

  addField(
    "date_of_manufacture",
    domMatch?.[1]?.trim() || mfdUseByPair?.[1] || null,
    null,
    "declaration"
  );
  addField(
    "best_before",
    mfdUseByPair?.[2] || bbMatch?.[1]?.trim() || null,
    null,
    "declaration"
  );

  // --- Batch Number (supports multi-segment/space-separated Indian inkjet codes on same line) ---
  const batchMatch =
    dateSource.match(
      /(?:Batch|Lot|B[.,]?[ \t]*No)[.:; \t]+([A-Z0-9/.\-◊#]+(?:[ \t]+[A-Z0-9/.\-◊#]+){0,2})/i
    ) ||
    text.match(
      /(?:Batch|Lot|B[.,]?[ \t]*No)[.:; \t]+([A-Z0-9/.\-◊#]+(?:[ \t]+[A-Z0-9/.\-◊#]+){0,2})/i
    );
  if (batchMatch) {
    addField("batch_number", batchMatch[1].trim(), null, "declaration");
  }

  // --- Ingredients ---
  const ingMatch =
    text.match(
      /\b(?:INGRED[A-Z]*|JGREDIENTS?)\b[:\s]+([\s\S]{10,800}?)(?=\n\s*(?:Nutritio|Sutrtion|Allergen|Llergen|En\s+Advice|Contains|FSSAI|MRP|Best|Mfg|For\s+feedback|$))/i
    ) ||
    text.match(
      /(?:^|\n)\s*(?:ENTS?[:\s]+)?((?:Potat[oc]|Wheat|Sugar|Milk|Salt|Water|Rice|Corn|Edible|Refined|Cocoa|Oats|Maida)\s*\(\d+%\)[\s\S]{10,700}?)(?=\n\s*(?:Nutritio|Sutrtion|Allergen|Llergen|En\s+Advice|Contains|FSSAI|MRP|$))/i
    );
  if (ingMatch) {
    addField("ingredients", ingMatch[1].replace(/\n/g, " ").trim(), null, "ingredients");
  }

  // --- Allergens ---
  const allergenMatch = text.match(
    /(?:(?:A?LLERGEN|EN)\s*(?:ADVICE|INFO(?:RMATION)?|WARNING|DECLARATION)[:\s]*([^\n]{4,200})|(Contains\s+(?:Soy|Milk|Wheat|Peanuts?|Tree\s*Nuts|Gluten|Eggs?|Fish|Mustard)[^\n]{0,120}))/i
  );
  const allergenVal = (allergenMatch?.[1] || allergenMatch?.[2])?.trim();
  if (allergenVal) {
    addField("allergens", allergenVal, null, "ingredients");
  }

  // --- Nutrition fields ---
  // Energy: explicitly match kcal/keal/cal before falling back to generic number (avoiding kJ misreads)
  const energyKcalMatch =
    text.match(/(?:Energy|Calories?)[^\n]{0,40}?(\d+(?:\.\d+)?)\s*(?:kcal|keal|cal)\b/i) ||
    text.match(/(?:Energy|Calories?)[:|\s]+(\d+(?:\.\d+)?)(?!\s*k?j\b)/i);
  if (energyKcalMatch && !/energy[^\n]*\d\s*kJ\b/i.test(text.match(/energy[^\n]*/i)?.[0]??"") || energyKcalMatch && /kcal/i.test(energyKcalMatch[0])) {
    addField("energy_kcal", energyKcalMatch[1], "kcal", "nutrition");
  }

  // Total Sugars: match "Total Sugars" explicitly or standalone "Sugars" not preceded by "Added"
  const totalSugarMatch =
    text.match(/Total\s*Sugar[s]?[:|\s]*(\d+(?:\.\d+)?)\s*g?/i) ||
    text.match(/(?:^|\n)\s*(?!Added\s+)Sugar[s]?[:|\s]*(\d+(?:\.\d+)?)\s*g?/i);
  if (totalSugarMatch) {
    addField("total_sugar_g", totalSugarMatch[1], "g", "nutrition");
  }

  const nutritionPatterns: [string, RegExp, string][] = [
    ["total_fat_g", /(?:Total\s*Fat)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["saturated_fat_g", /(?:Saturated\s*Fat)[^0-9\n]{0,6}(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["trans_fat_g", /(?:Trans\s*Fat)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["carbohydrates_g", /(?:(?:Total\s*)?Carbohydrate[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["added_sugar_g", /(?:Added\s*Sugar[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["protein_g", /(?:Protein[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["sodium_mg", /(?:Sodium)[:|\s]*(\d+(?:\.\d+)?)\s*(mg|g)?/i, "mg"],
    ["dietary_fiber_g", /(?:(?:Dietary\s*)?Fib[er]+)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["cholesterol_mg", /(?:Cholesterol)[:|\s]*(\d+(?:\.\d+)?)\s*(?:mg)?/i, "mg"],
  ];

  for (const [key, pattern, unit] of nutritionPatterns) {
    const m = text.match(pattern);
    if (m) {
      addField(key, m[1], key === "sodium_mg" ? (m[2] || unit) : unit, "nutrition");
    }
  }

  // --- Veg/Non-veg (best-effort text heuristic; mark for review) ---
  const vegMatch = text.match(/\b(vegetarian|non[\s-]*vegetarian|veg|non[\s-]*veg)\b/i);
  const vegStatus: "veg" | "non_veg" | "uncertain" = vegMatch
    ? vegMatch[1].toLowerCase().includes("non")
      ? "non_veg"
      : "veg"
    : "uncertain";

  return { fields, reviewFlags, brand: detectedBrand, vegStatus };
}
