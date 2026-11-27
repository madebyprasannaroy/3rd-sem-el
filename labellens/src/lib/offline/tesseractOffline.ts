/**
 * tesseractOffline.ts — Local Offline Tesseract OCR Engine
 *
 * Runs Tesseract.js entirely in the browser with a locally bundled
 * `eng.traineddata` file — zero CDN or network fetches.
 *
 * Pipeline:
 *   1. Canvas preprocessing (grayscale, contrast boost, resolution downscale)
 *   2. Tesseract.js recognition with local worker & traineddata
 *   3. Structured output with confidence scores, bounding boxes, NEEDS_REVIEW flags
 */

import type { ExtractedFieldResult, ExtractionResponse } from "@/core/geminiExtractor";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TesseractWordResult {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface TesseractBlockResult {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OfflineOCRResult {
  /** Full raw extracted text */
  rawText: string;
  /** Per-word results with confidence and bounding box */
  words: TesseractWordResult[];
  /** Block-level results with confidence and bounding box */
  blocks: TesseractBlockResult[];
  /** Average confidence across all recognized words (0–100) */
  avgConfidence: number;
  /** Processing time in milliseconds */
  processingTimeMs: number;
  /** Structured extraction result compatible with the online engine */
  extraction: ExtractionResponse;
  /** Fields flagged as NEEDS_REVIEW */
  reviewFlags: string[];
}

// ─── Canvas Preprocessing ─────────────────────────────────────────────────────

/** Maximum dimension to downscale to for speed (keeps aspect ratio; never upscales small JPEGs) */
const MAX_DIMENSION = 1800;

/**
 * Preprocess an image blob via canvas: optional rotation and downscaling of huge photos.
 * Preserves native 1x pixel sharpness and natural RGB tonal range so Tesseract's internal
 * Leptonica Otsu binarizer handles foil highlights/shadows cleanly without JPEG blur.
 */
export async function preprocessImage(
  imageSource: Blob | string,
  rotationDeg: 0 | 90 | 180 | 270 = 0
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";

      const url =
        typeof imageSource === "string"
          ? imageSource
          : URL.createObjectURL(imageSource);

      img.onload = () => {
        try {
          const origLongEdge = Math.max(img.width, img.height);
          const scale = origLongEdge > MAX_DIMENSION ? MAX_DIMENSION / origLongEdge : 1;

          const scaledW = Math.round(img.width * scale);
          const scaledH = Math.round(img.height * scale);
          const swapAxes = rotationDeg === 90 || rotationDeg === 270;

          const canvas = document.createElement("canvas");
          canvas.width = swapAxes ? scaledH : scaledW;
          canvas.height = swapAxes ? scaledW : scaledH;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("2D canvas context unavailable");
          }

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";

          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          if (rotationDeg !== 0) {
            ctx.rotate((rotationDeg * Math.PI) / 180);
          }
          ctx.drawImage(img, -scaledW / 2, -scaledH / 2, scaledW, scaledH);
          ctx.restore();

          canvas.toBlob(
            (blob) => {
              if (typeof imageSource !== "string") URL.revokeObjectURL(url);
              if (blob) resolve(blob);
              else reject(new Error("Canvas toBlob returned null"));
            },
            "image/png"
          );
        } catch (e) {
          if (typeof imageSource !== "string") URL.revokeObjectURL(url);
          reject(e);
        }
      };

      img.onerror = () => {
        if (typeof imageSource !== "string") URL.revokeObjectURL(url);
        reject(new Error("Failed to load image for preprocessing"));
      };
      img.src = url;
    } catch (e) {
      reject(e);
    }
  });
}

// ─── Tesseract Worker Management ──────────────────────────────────────────────

let workerInstance: any = null;

/**
 * Lazily initializes and caches the Tesseract worker with locally bundled
 * eng.traineddata. Zero network fetches.
 */
async function getWorker(): Promise<any> {
  if (workerInstance) return workerInstance;

  // Dynamic import to keep bundle splitting for SSR compatibility
  const Tesseract = await import("tesseract.js");

  const worker = await Tesseract.createWorker("eng", 1, {
    // Point all paths to local bundles in /public — zero CDN
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/tesseract-core-simd.wasm.js",
    langPath: "/tessdata",
    workerBlobURL: false,
    // Keep eng.traineddata.gz compressed locally; worker gunzips it in-browser
    cacheMethod: "none",
    gzip: true,
  });

  workerInstance = worker;
  return worker;
}

/** Terminate the cached worker (cleanup) */
export async function terminateWorker(): Promise<void> {
  if (workerInstance) {
    try { await workerInstance.terminate(); } catch {}
    workerInstance = null;
  }
}

// ─── Field Extraction from Raw OCR Text ───────────────────────────────────────

interface ParsedField {
  key: string;
  value: string | null;
  unit: string | null;
  confidence: number;
  status: "ok" | "uncertain" | "missing";
  panel_source: "front" | "ingredients" | "nutrition" | "declaration" | "unknown";
}

/**
 * Extracts structured fields from raw OCR text using resilient regex patterns
 * for Indian packaged food labels (Legal Metrology / FSSAI formats).
 */
export function extractFieldsFromText(
  rawText: string,
  avgConfidence: number
): { fields: ParsedField[]; reviewFlags: string[]; brand?: string | null; vegStatus?: "veg" | "non_veg" | "uncertain" } {
  const text = rawText
    .replace(/\r\n/g, "\n")
    .replace(/^---\s*[A-Z_]+\s*---\s*$/gm, "");
  const fields: ParsedField[] = [];
  const reviewFlags: string[] = [];

  const baseConf = Math.max(0.25, Math.min(avgConfidence / 100, 0.95));
  const confThreshold = 0.60;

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

  // Clean lines (drop obvious panel separators and single-symbol OCR noise)
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^---\s*[A-Z_]+\s*---$/.test(l));

  // --- Product / Commodity Name ---
  const proprietaryMatch = text.match(
    /(?:PROPRIETARY\s+FOOD|PRODUCT\s+NAME)[:\-\s]+([A-Z0-9][A-Za-z0-9\s,&()\-]{3,60})/i
  );
  const creamStyleMatch = text.match(
    /((?:AMERICAN\s+STYLE|CLASSIC|MAGIC\s+MASALA|SPANISH|HOT\s+'?N'?\s+SWEET)[A-Za-z0-9\s&'\-]{3,50}|[A-Z][A-Za-z]{2,}\s+CHIPS\b(?:\s*\([^)]+\))?)/i
  );
  const meaningfulLine = lines.find(
    (l) =>
      l.length >= 10 &&
      (l.match(/[A-Za-z]{4,}/g) || []).length >= 2 &&
      !/^(?:for\s+feedback|or\s+call|or\s+email|ingredients|allergen|nutritional|match\s+the|to\s+know)/i.test(l)
  );
  const detectedProductName =
    proprietaryMatch?.[1]?.trim() ||
    creamStyleMatch?.[1]?.trim() ||
    meaningfulLine ||
    null;
  addField("product_name", detectedProductName, null, "front");

  // --- Brand ---
  const brandMatch = text.match(/\b(LAY'?S|PEPSICO|BRITANNIA|PARLE|ITC|HALDIRAM'?S?|NESTLE|AMUL|DABUR|MARICO|KURKURE)\b/i);
  const detectedBrand = brandMatch ? brandMatch[1].trim() : null;
  if (detectedBrand) {
    addField("brand", detectedBrand, null, "front");
  }

  // --- MRP ---
  const mrpMatch =
    text.match(/(?:M\.?R\.?P\.?|Maximum\s+Retail\s+Price|MARR?S|VRP|MRB)[.,:\s]*(?:Rs[.,]?|INR|₹)?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\/-)?/i) ||
    text.match(/(?:Rs[.,]?|₹)\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\/-|\.)?\s*\(?\s*INCL/i) ||
    text.match(/\b(\d{1,4}(?:\.\d{1,2})?)\s*(?:\/-)?\s*\(\s*INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i);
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
  const uspMatch = text.match(
    /(?:UNIT\s*SALE\s*PRICE[:\s]*)?(?:Rs[.,]?|₹)\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER\s*(g|kg|ml|l|unit|pc))/i
  );
  if (uspMatch) {
    addField("unit_sale_price", `₹${uspMatch[1]} per ${uspMatch[2].toLowerCase()}`, null, "declaration");
  }

  // --- Net Quantity / Serve Size ---
  const netQtyMatch = text.match(
    /(?:Net\s*(?:Wt|Weight|Qty|Quantity|Content)|Pack\s*<?)[.:\s]*(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?)\b/i
  );
  if (netQtyMatch) {
    const unit = netQtyMatch[2].toLowerCase()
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

  // --- FSSAI License ---
  const fssaiMatch = text.match(/(?:FSSAI|Mkt\.?\s*Lic\.?\s*No\.?|Lic\.?\s*No\.?|License\s*No\.?)[:\s]*(\d{14})/i);
  if (fssaiMatch) {
    addField("fssai_license", fssaiMatch[1], null, "declaration");
  } else {
    const standalone14 = text.match(/\b(\d{14})\b/);
    if (standalone14) {
      addField("fssai_license", standalone14[1], null, "declaration");
    } else {
      addField("fssai_license", null, null, "declaration");
    }
  }

  // --- Barcode (EAN-13 with optional spaces; exclude FSSAI Lic. No. numbers / 100-prefix licenses) ---
  const textWithoutLic = text
    .replace(/(?:Lic[.,]?\s*No[.,]?|FSSAI|N[1-5]:)[^\n]*/gi, " ")
    .replace(/\b10[03]\d{10,11}\b/g, " ");
  const barcodeMatch =
    textWithoutLic.match(/\b(8[ ]*90\d{3,4}[ ]*\d{6})\b/) ||
    textWithoutLic.match(/\b([2-9][ ]*\d{6}[ ]*\d{6})\b/);
  if (barcodeMatch) {
    const digits = barcodeMatch[1].replace(/\s+/g, "");
    if (digits.length === 13 || digits.length === 12) {
      addField("barcode", digits, null, "declaration");
    }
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
  const mfdUseByPair = text.match(
    /(\d{1,2}\/\d{1,2}\/\d{2,4})\s*[&,\s]+\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/
  );
  const domMatch = text.match(
    /(?:Date\s*of\s*(?:Mfg|Manufacturing|Manufacture|Packing|Pack)|Mfg\.?\s*(?:Dt|Date)|MFD|DOM|PKD)[.:\s&A-Z]*(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|\w{3,9}\s+\d{2,4})/i
  );
  const bbMatch = text.match(
    /(?:Best\s*Before|Exp(?:iry)?\.?\s*(?:Date)?|Use\s*By|BB)[.:\s]*(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|\d+\s*months?\s*from\s*(?:mfg|manufacture|packing|packaging|DOM))/i
  );

  addField("date_of_manufacture", domMatch?.[1]?.trim() || mfdUseByPair?.[1] || null, null, "declaration");
  addField(
    "best_before",
    mfdUseByPair?.[2] || bbMatch?.[1]?.trim() || null,
    null,
    "declaration"
  );

  // --- Batch Number ---
  const batchMatch = text.match(
    /(?:Batch|Lot|B[.,]?\s*No)[.:;\s]+([A-Z0-9/.\-]{3,30})/i
  );
  if (batchMatch) {
    addField("batch_number", batchMatch[1].trim(), null, "declaration");
  }

  // --- Ingredients ---
  const ingMatch =
    text.match(/\b(?:INGRED[A-Z]*|JGREDIENTS?)\b[:\s]+([\s\S]{10,800}?)(?=\n\s*(?:Nutritio|Sutrtion|Allergen|Llergen|En\s+Advice|Contains|FSSAI|MRP|Best|Mfg|For\s+feedback|$))/i) ||
    text.match(/(?:^|\n)\s*(?:ENTS?[:\s]+)?((?:Potat[oc]|Wheat|Sugar|Milk|Salt|Water|Rice|Corn|Edible|Refined|Cocoa|Oats|Maida)\s*\(\d+%\)[\s\S]{10,700}?)(?=\n\s*(?:Nutritio|Sutrtion|Allergen|Llergen|En\s+Advice|Contains|FSSAI|MRP|$))/i);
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
  const nutritionPatterns: [string, RegExp, string][] = [
    ["energy_kcal", /(?:Energy|Calories?)[:|\s]*(\d+(?:\.\d+)?)\s*(?:k?cal|keal|kj)?/i, "kcal"],
    ["total_fat_g", /(?:Total\s*Fat)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["saturated_fat_g", /(?:Saturated\s*Fat)[^0-9\n]{0,6}(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["trans_fat_g", /(?:Trans\s*Fat)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["carbohydrates_g", /(?:(?:Total\s*)?Carbohydrate[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["total_sugar_g", /(?:(?:Total\s*)?Sugar[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["added_sugar_g", /(?:Added\s*Sugar[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["protein_g", /(?:Protein[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["sodium_mg", /(?:Sodium)[:|\s]*(\d+(?:\.\d+)?)\s*(?:mg)?/i, "mg"],
    ["dietary_fiber_g", /(?:(?:Dietary\s*)?Fib[er]+)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["cholesterol_mg", /(?:Cholesterol)[:|\s]*(\d+(?:\.\d+)?)\s*(?:mg)?/i, "mg"],
  ];

  for (const [key, pattern, unit] of nutritionPatterns) {
    const m = text.match(pattern);
    if (m) {
      addField(key, m[1], unit, "nutrition");
    }
  }

  // --- Veg/Non-veg (best-effort text heuristic; mark for review) ---
  const vegMatch = text.match(/\b(vegetarian|non[\s-]*vegetarian|veg|non[\s-]*veg)\b/i);
  const vegStatus: "veg" | "non_veg" | "uncertain" = vegMatch
    ? vegMatch[1].toLowerCase().includes("non") ? "non_veg" : "veg"
    : "uncertain";

  return { fields, reviewFlags, brand: detectedBrand, vegStatus };
}

// ─── Main OCR Function ────────────────────────────────────────────────────────

/** Score OCR result by count of readable alphanumeric words + overall confidence */
function scoreOcrResult(data: any): number {
  const words: any[] = data?.words || [];
  const goodWords = words.filter(
    (w) => typeof w?.text === "string" && /[a-zA-Z0-9]{2,}/.test(w.text) && (w.confidence ?? 0) >= 45
  );
  return goodWords.length * 10 + (typeof data?.confidence === "number" ? data.confidence : 0);
}

/**
 * Run full offline OCR extraction on one or more images.
 * Automatically probes 90° / 270° rotation when a panel (e.g. rotated nutrition/MRP strip)
 * has low initial readability at 0°.
 */
export async function runOfflineOCR(
  images: { panel: string; dataUrl: string }[]
): Promise<OfflineOCRResult> {
  const startTime = performance.now();

  if (images.length === 0) {
    throw new Error("No images provided for offline OCR.");
  }

  const worker = await getWorker();

  let combinedText = "";
  const allWords: TesseractWordResult[] = [];
  const allBlocks: TesseractBlockResult[] = [];
  let totalConfidence = 0;
  let wordCount = 0;
  let maxImgWidth = 1;
  let maxImgHeight = 1;

  async function recognizeWithRotation(dataUrl: string, rot: 0 | 90 | 180 | 270) {
    let input: Blob;
    try {
      input = await preprocessImage(dataUrl, rot);
    } catch {
      const res = await fetch(dataUrl);
      input = await res.blob();
    }
    return worker.recognize(input);
  }

  for (const image of images) {
    let bestResult = await recognizeWithRotation(image.dataUrl, 0);
    let bestScore = scoreOcrResult(bestResult?.data);
    const initialConf = bestResult?.data?.confidence ?? 0;

    // If initial orientation yields moderate/poor readability or sideways layout,
    // automatically probe 270° and 90° orientations and keep the clearest result.
    if (bestScore < 850 || initialConf < 58) {
      for (const angle of [270, 90] as const) {
        try {
          const candidate = await recognizeWithRotation(image.dataUrl, angle);
          const candidateScore = scoreOcrResult(candidate?.data);
          if (candidateScore > bestScore * 1.1) {
            bestResult = candidate;
            bestScore = candidateScore;
          }
        } catch {
          // Keep current best result if orientation probe fails
        }
      }
    }

    if (bestResult?.data?.text) {
      combinedText += `\n--- ${image.panel.toUpperCase()} ---\n${bestResult.data.text}\n`;
    }

    // Collect block-level data and derive canvas dimensions
    if (bestResult?.data?.blocks) {
      for (const b of bestResult.data.blocks) {
        if (b?.bbox) {
          maxImgWidth = Math.max(maxImgWidth, b.bbox.x1 || 1);
          maxImgHeight = Math.max(maxImgHeight, b.bbox.y1 || 1);
        }
        allBlocks.push({
          text: b.text || "",
          confidence: typeof b.confidence === "number" ? b.confidence : 0,
          bbox: b.bbox,
        });
      }
    }

    // Collect word-level data
    if (bestResult?.data?.words) {
      for (const w of bestResult.data.words) {
        if (w?.bbox) {
          maxImgWidth = Math.max(maxImgWidth, w.bbox.x1 || 1);
          maxImgHeight = Math.max(maxImgHeight, w.bbox.y1 || 1);
        }
        allWords.push({
          text: w.text,
          confidence: w.confidence,
          bbox: w.bbox,
        });
        totalConfidence += w.confidence;
        wordCount++;
      }
    }
  }

  const avgConfidence = wordCount > 0 ? totalConfidence / wordCount : 0;
  const { fields, reviewFlags, brand: detectedBrand, vegStatus } = extractFieldsFromText(
    combinedText,
    avgConfidence
  );

  // Best-effort word-to-field bounding box & confidence matching (normalized 0-1000)
  function findFieldBBox(val: string | null): {
    bbox?: [number, number, number, number];
    confidence?: number;
  } {
    if (!val || allWords.length === 0) return {};
    const tokens = val
      .toLowerCase()
      .replace(/[₹.,:;()]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 4);
    if (tokens.length === 0) return {};

    const matched = allWords.filter((w) => {
      const wt = w.text.toLowerCase().replace(/[₹.,:;()]/g, "");
      return wt.length >= 2 && tokens.some((tok) => wt.includes(tok) || tok.includes(wt));
    });
    if (matched.length === 0) return {};

    const x0 = Math.min(...matched.map((m) => m.bbox.x0));
    const y0 = Math.min(...matched.map((m) => m.bbox.y0));
    const x1 = Math.max(...matched.map((m) => m.bbox.x1));
    const y1 = Math.max(...matched.map((m) => m.bbox.y1));
    const wordAvg = matched.reduce((acc, m) => acc + m.confidence, 0) / matched.length / 100;

    return {
      bbox: [
        Math.round((y0 / maxImgHeight) * 1000),
        Math.round((x0 / maxImgWidth) * 1000),
        Math.round((y1 / maxImgHeight) * 1000),
        Math.round((x1 / maxImgWidth) * 1000),
      ],
      confidence: Math.max(0, Math.min(1, wordAvg)),
    };
  }

  // Build product summary from extracted fields
  const productName = fields.find((f) => f.key === "product_name")?.value || null;
  const brand = detectedBrand || fields.find((f) => f.key === "brand")?.value || null;

  const extraction: ExtractionResponse = {
    detected_panels: images.map(
      (i) => i.panel as "front" | "ingredients" | "nutrition" | "declaration"
    ).filter((p) => ["front", "ingredients", "nutrition", "declaration"].includes(p)),
    product_summary: {
      product_name: productName,
      brand: brand,
      category: null,
      veg_non_veg: vegStatus || "uncertain",
    },
    fields: fields.map((f) => {
      const match = findFieldBBox(f.value);
      const conf = match.confidence ?? f.confidence;
      const status: "ok" | "uncertain" | "missing" =
        !f.value ? "missing" : conf < 0.6 ? "uncertain" : f.status;
      return {
        key: f.key,
        value: f.value,
        unit: f.unit,
        confidence: conf,
        status,
        panel_source: f.panel_source,
        bounding_box: match.bbox,
      };
    }),
  };

  const processingTimeMs = Math.round(performance.now() - startTime);

  return {
    rawText: combinedText.trim(),
    words: allWords,
    blocks: allBlocks,
    avgConfidence,
    processingTimeMs,
    extraction,
    reviewFlags,
  };
}
