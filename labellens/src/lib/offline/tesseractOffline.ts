/**
 * tesseractOffline.ts — Local Offline Tesseract OCR Engine
 *
 * Runs Tesseract.js entirely in the browser with a locally bundled
 * `eng.traineddata.gz` file — zero CDN or network fetches.
 *
 * Pipeline:
 *   1. Auto-detect WebAssembly SIMD support and load matching local core
 *   2. Canvas preprocessing (upscale narrow images <1000px, grayscale + contrast enhancement)
 *   3. Tesseract.js recognition with IndexedDB traineddata caching (cacheMethod: "write")
 *   4. Per-panel bounding-box normalization (0-1000) and Indian Legal Metrology regex parsing
 */

import type { ExtractedFieldResult, ExtractionResponse } from "@/core/geminiExtractor";
import { normalizePanelForDb } from "@/core/uploadValidation";
import { validateGs1BarcodeChecksum } from "@/core/fieldCanonical";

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

export interface PanelOcrRecord {
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  width: number;
  height: number;
  words: TesseractWordResult[];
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

const MAX_DIMENSION = 2000;
const MIN_TARGET_WIDTH = 1200;

interface PreprocessedImage {
  blob: Blob;
  width: number;
  height: number;
}

async function preprocessImageWithDims(
  imageSource: Blob | string,
  rotationDeg: 0 | 90 | 180 | 270 = 0
): Promise<PreprocessedImage> {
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
          const origW = Math.max(1, img.width);
          const origH = Math.max(1, img.height);
          const origLongEdge = Math.max(origW, origH);

          let scale = 1;
          if (origW < MIN_TARGET_WIDTH) {
            scale = Math.min(MIN_TARGET_WIDTH / origW, MAX_DIMENSION / origLongEdge);
          } else if (origLongEdge > MAX_DIMENSION) {
            scale = MAX_DIMENSION / origLongEdge;
          }

          const scaledW = Math.max(1, Math.round(origW * scale));
          const scaledH = Math.max(1, Math.round(origH * scale));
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

          // Lightweight grayscale + contrast enhancement for crisp label text
          try {
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const data = imgData.data;
            const contrast = 1.22;
            for (let i = 0; i < data.length; i += 4) {
              const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
              const boosted = Math.max(0, Math.min(255, (lum - 128) * contrast + 128));
              data[i] = boosted;
              data[i + 1] = boosted;
              data[i + 2] = boosted;
            }
            ctx.putImageData(imgData, 0, 0);
          } catch {
            // If canvas is tainted, skip pixel loop and rely on drawImage output
          }

          canvas.toBlob(
            (blob) => {
              if (typeof imageSource !== "string") URL.revokeObjectURL(url);
              if (blob) resolve({ blob, width: canvas.width, height: canvas.height });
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

/**
 * Preprocess an image blob via canvas: upscales narrow images (<1000px), applies grayscale & contrast boost,
 * and rotates/downscales oversized photos.
 */
export async function preprocessImage(
  imageSource: Blob | string,
  rotationDeg: 0 | 90 | 180 | 270 = 0
): Promise<Blob> {
  const res = await preprocessImageWithDims(imageSource, rotationDeg);
  return res.blob;
}

// ─── Tesseract Worker Management ──────────────────────────────────────────────

let workerInstance: any = null;
let workerUsesSimd = false;

function detectWasmSimd(): boolean {
  try {
    if (typeof WebAssembly !== "object" || typeof WebAssembly.validate !== "function") {
      return false;
    }
    return WebAssembly.validate(
      new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
        253, 15, 253, 98, 11,
      ])
    );
  } catch {
    return false;
  }
}

async function createTesseractWorker(useSimd: boolean): Promise<any> {
  const Tesseract = await import("tesseract.js");
  const corePath = useSimd
    ? "/tesseract/tesseract-core-simd.wasm.js"
    : "/tesseract/tesseract-core.wasm.js";

  return Tesseract.createWorker("eng", 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath,
    langPath: "/tessdata",
    workerBlobURL: false,
    cacheMethod: "write",
    gzip: true,
  });
}

/**
 * Lazily initializes and caches the Tesseract worker with locally bundled
 * eng.traineddata.gz and SIMD/non-SIMD auto-selected WASM core.
 * Falls back cleanly to non-SIMD core if SIMD initialization fails.
 */
async function getWorker(): Promise<any> {
  if (workerInstance) return workerInstance;

  const preferSimd = detectWasmSimd();
  try {
    const worker = await createTesseractWorker(preferSimd);
    workerInstance = worker;
    workerUsesSimd = preferSimd;
    return worker;
  } catch (simdErr) {
    if (!preferSimd) {
      throw simdErr;
    }
    console.warn("SIMD Tesseract worker initialization failed, falling back to non-SIMD core:", simdErr);
    const fallbackWorker = await createTesseractWorker(false);
    workerInstance = fallbackWorker;
    workerUsesSimd = false;
    return fallbackWorker;
  }
}

/** Terminate the cached worker (cleanup) */
export async function terminateWorker(): Promise<void> {
  if (workerInstance) {
    try {
      await workerInstance.terminate();
    } catch {}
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
  if (energyKcalMatch) {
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
    ? vegMatch[1].toLowerCase().includes("non")
      ? "non_veg"
      : "veg"
    : "uncertain";

  return { fields, reviewFlags, brand: detectedBrand, vegStatus };
}

// ─── Main OCR Function ────────────────────────────────────────────────────────

function scoreOcrResult(data: any): number {
  const words: any[] = data?.words || [];
  const goodWords = words.filter(
    (w) =>
      typeof w?.text === "string" &&
      /[a-zA-Z0-9]{2,}/.test(w.text) &&
      (w.confidence ?? 0) >= 45
  );
  return goodWords.length * 10 + (typeof data?.confidence === "number" ? data.confidence : 0);
}

/**
 * Run full offline OCR extraction on one or more images.
 * Automatically probes 90° / 270° rotation when a panel has low initial readability at 0°.
 * Normalizes each field's bounding box against its own panel image's exact dimensions.
 */
export async function runOfflineOCR(
  images: { panel: string; dataUrl: string }[]
): Promise<OfflineOCRResult> {
  const startTime = performance.now();

  if (images.length === 0) {
    throw new Error("No images provided for offline OCR.");
  }

  let worker = await getWorker();

  let combinedText = "";
  const allWords: TesseractWordResult[] = [];
  const allBlocks: TesseractBlockResult[] = [];
  const panelRecords: PanelOcrRecord[] = [];
  let totalConfidence = 0;
  let wordCount = 0;

  async function recognizeWithRotation(
    dataUrl: string,
    rot: 0 | 90 | 180 | 270
  ): Promise<{ result: any; width: number; height: number }> {
    let input: Blob;
    let width = 1200;
    let height = 1200;
    try {
      const prep = await preprocessImageWithDims(dataUrl, rot);
      input = prep.blob;
      width = prep.width;
      height = prep.height;
    } catch {
      const res = await fetch(dataUrl);
      input = await res.blob();
    }
    try {
      const result = await worker.recognize(input);
      return { result, width, height };
    } catch (recErr) {
      if (workerUsesSimd) {
        console.warn("SIMD worker recognition failed, retrying with non-SIMD core:", recErr);
        await terminateWorker();
        worker = await createTesseractWorker(false);
        workerInstance = worker;
        workerUsesSimd = false;
        const result = await worker.recognize(input);
        return { result, width, height };
      }
      throw recErr;
    }
  }

  for (const image of images) {
    let best = await recognizeWithRotation(image.dataUrl, 0);
    let bestScore = scoreOcrResult(best.result?.data);
    const initialConf = best.result?.data?.confidence ?? 0;

    if (bestScore < 850 || initialConf < 58) {
      for (const angle of [270, 90] as const) {
        try {
          const candidate = await recognizeWithRotation(image.dataUrl, angle);
          const candidateScore = scoreOcrResult(candidate.result?.data);
          if (candidateScore > bestScore * 1.1) {
            best = candidate;
            bestScore = candidateScore;
          }
        } catch {
          // Keep current best result if orientation probe fails
        }
      }
    }

    const bestResult = best.result;
    if (bestResult?.data?.text) {
      combinedText += `\n--- ${image.panel.toUpperCase()} ---\n${bestResult.data.text}\n`;
    }

    let panelWidth = best.width;
    let panelHeight = best.height;
    const panelWords: TesseractWordResult[] = [];

    if (bestResult?.data?.blocks) {
      for (const b of bestResult.data.blocks) {
        if (b?.bbox) {
          panelWidth = Math.max(panelWidth, b.bbox.x1 || 1);
          panelHeight = Math.max(panelHeight, b.bbox.y1 || 1);
        }
        allBlocks.push({
          text: b.text || "",
          confidence: typeof b.confidence === "number" ? b.confidence : 0,
          bbox: b.bbox,
        });
      }
    }

    if (bestResult?.data?.words) {
      for (const w of bestResult.data.words) {
        if (w?.bbox) {
          panelWidth = Math.max(panelWidth, w.bbox.x1 || 1);
          panelHeight = Math.max(panelHeight, w.bbox.y1 || 1);
        }
        const wordItem: TesseractWordResult = {
          text: w.text,
          confidence: w.confidence,
          bbox: w.bbox,
        };
        panelWords.push(wordItem);
        allWords.push(wordItem);
        totalConfidence += w.confidence;
        wordCount++;
      }
    }

    panelRecords.push({
      panel: image.panel,
      dbPanel: normalizePanelForDb(image.panel),
      width: Math.max(1, panelWidth),
      height: Math.max(1, panelHeight),
      words: panelWords,
    });
  }

  const avgConfidence = wordCount > 0 ? totalConfidence / wordCount : 0;
  const { fields, reviewFlags, brand: detectedBrand, vegStatus } = extractFieldsFromText(
    combinedText,
    avgConfidence
  );

  // Per-panel bounding-box & confidence matching (normalized 0-1000 against that panel's own image dimensions)
  function findFieldBBox(
    val: string | null,
    panelSource: ParsedField["panel_source"]
  ): {
    bbox?: [number, number, number, number];
    confidence?: number;
  } {
    if (!val || panelRecords.length === 0) return {};
    const tokens = val
      .toLowerCase()
      .replace(/[₹.,:;()]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .slice(0, 4);
    if (tokens.length === 0) return {};

    // Strictly scope bounding boxes to the matching panel (or full_pack single-image captures)
    const searchOrder =
      panelSource !== "unknown"
        ? panelRecords.filter(
            (p) => p.dbPanel === panelSource || p.panel === panelSource || p.panel === "full_pack"
          )
        : panelRecords;
    if (searchOrder.length === 0) return {};

    let bestPanel: PanelOcrRecord | null = null;
    let bestMatched: TesseractWordResult[] = [];

    for (const rec of searchOrder) {
      const matched = rec.words.filter((w) => {
        const wt = w.text.toLowerCase().replace(/[₹.,:;()]/g, "");
        return wt.length >= 2 && tokens.some((tok) => wt.includes(tok) || tok.includes(wt));
      });
      if (matched.length > bestMatched.length) {
        bestMatched = matched;
        bestPanel = rec;
      }
    }

    if (!bestPanel || bestMatched.length === 0) return {};

    const x0 = Math.min(...bestMatched.map((m) => m.bbox.x0));
    const y0 = Math.min(...bestMatched.map((m) => m.bbox.y0));
    const x1 = Math.max(...bestMatched.map((m) => m.bbox.x1));
    const y1 = Math.max(...bestMatched.map((m) => m.bbox.y1));
    const wordAvg =
      bestMatched.reduce((acc, m) => acc + m.confidence, 0) / bestMatched.length / 100;

    return {
      bbox: [
        Math.max(0, Math.min(1000, Math.round((y0 / bestPanel.height) * 1000))),
        Math.max(0, Math.min(1000, Math.round((x0 / bestPanel.width) * 1000))),
        Math.max(0, Math.min(1000, Math.round((y1 / bestPanel.height) * 1000))),
        Math.max(0, Math.min(1000, Math.round((x1 / bestPanel.width) * 1000))),
      ],
      confidence: Math.max(0, Math.min(1, wordAvg)),
    };
  }

  const productName = fields.find((f) => f.key === "product_name")?.value || null;
  const brand = detectedBrand || fields.find((f) => f.key === "brand")?.value || null;
  const category = fields.find((f) => f.key === "category")?.value || null;

  const detectedPanels = Array.from(
    new Set(images.map((i) => normalizePanelForDb(i.panel)))
  );

  const extraction: ExtractionResponse = {
    detected_panels: detectedPanels,
    product_summary: {
      product_name: productName,
      brand,
      category,
      veg_non_veg: vegStatus || "uncertain",
    },
    fields: fields.map((f) => {
      const match = findFieldBBox(f.value, f.panel_source);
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
