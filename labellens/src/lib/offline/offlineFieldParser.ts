/**
 * offlineFieldParser.ts — Spatial Scene-Text Field Parser & Anti-Garbage Hygiene
 *
 * Consumes spatial line detections ({ text, confidence, bbox, panel, dbPanel }) from PaddleOCR
 * (or fallback raw text) to extract Indian FSSAI & Legal Metrology (Packaged Commodities) fields
 * with row-clustered nutrition parsing, rotated statutory strip handling, and calibrated confidence.
 */

import { canonicalizeFieldKey, validateGs1BarcodeChecksum } from "@/core/fieldCanonical";
import { normalizePanelForDb } from "@/core/uploadValidation";

export type PanelSource = "front" | "ingredients" | "nutrition" | "declaration" | "unknown";

export interface SpatialBBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SpatialOcrLine {
  text: string;
  /** Recognition confidence in 0..1 */
  confidence: number;
  bbox: SpatialBBox;
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  isRotatedStrip?: boolean;
}

export interface PanelSpatialRecord {
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  width: number;
  height: number;
  lines: SpatialOcrLine[];
  rawText: string;
}

export interface ParsedField {
  key: string;
  value: string | null;
  unit: string | null;
  /** Calibrated confidence 0..1 */
  confidence: number;
  status: "ok" | "uncertain" | "missing";
  panel_source: PanelSource;
  bounding_box?: [number, number, number, number];
}

export interface OfflineParseContext {
  barcode?: string;
  brandHint?: string;
  panelRecords?: PanelSpatialRecord[];
}

export interface ClusteredTableRow {
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  cy: number;
  rowText: string;
  lines: SpatialOcrLine[];
}

// ─── Brand & Anti-Garbage Rules ───────────────────────────────────────────────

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

/** Optional consumer title/brand hints ONLY used when verified optical barcode was decoded AND front OCR failed/garbled */
const BARCODE_BRAND_HINTS: Array<{ prefixOrExact: string; brand: string; productName?: string }> = [
  {
    prefixOrExact: "8901491101813",
    brand: "Lay's",
    productName: "Lay's American Style Cream & Onion Potato Chips",
  },
  {
    prefixOrExact: "8901491101837",
    brand: "Lay's",
    productName: "Lay's India's Magic Masala Potato Chips",
  },
  { prefixOrExact: "8901491", brand: "Lay's" },
  { prefixOrExact: "8901063", brand: "Britannia" },
  { prefixOrExact: "8901719", brand: "Parle" },
  { prefixOrExact: "8901058", brand: "Nestle" },
  { prefixOrExact: "8901262", brand: "Amul" },
  { prefixOrExact: "8904063", brand: "Haldiram's" },
];

const PROMO_SLOGAN_REGEX =
  /^(?:finest\s+potatoes|tasty|new\s+(?:pack|improved)|best\s+quality|serving\s+suggestion|made\s+with|no\s+preservatives|100%\s+real|delicious|crispy|crunchy|share\s+a\s+bag|enjoy\s+the|grab\s+a\s+pack|har\s+moment)/i;

const STATUTORY_LINE_REGEX =
  /^(?:for\s+feedback|or\s+call|or\s+email|ingredients?|allergen|nutritional?|nutrition\s+info|match\s+the|to\s+know|proprietary\s+food|food\s+category|mrp|mfg|pkd|use\s+by|best\s+before|batch|b\.?\s*no|lot\s*no|net\s*(?:wt|qty|weight)|unit\s*sale\s*price|usp|fssai|lic\.?\s*no|pepsico\s+india\s+holdings)/i;

const CATEGORY_DESCRIPTOR_REGEX = /^(?:potato\s+fritters|namkeen|salted\s+snacks|extruded\s+snacks|proprietary\s+food)$/i;

const ALLOWED_SHORT_TOKENS = new Set([
  "n",
  "a",
  "s",
  "g",
  "kg",
  "ml",
  "l",
  "mg",
  "of",
  "by",
  "to",
  "in",
  "on",
  "or",
  "no",
  "wt",
  "pc",
  "&",
]);

export function cleanOcrLine(raw: string): string {
  return raw
    .replace(/[|~`]+/g, " ")
    .replace(/^[^A-Za-z0-9₹]+|[^A-Za-z0-9)%]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strict text-quality hygiene filter.
 * Rejects garbled OCR strings like `"PepsiCo A A pe Ekg 04"`, `"rs REY"`,
 * high symbol density, and promotional slogans / statutory metadata lines.
 */
export function isGarbledOcrText(raw: string): boolean {
  const cleaned = cleanOcrLine(raw);
  if (!cleaned || cleaned.length < 3) return true;

  if (PROMO_SLOGAN_REGEX.test(cleaned)) return true;
  if (STATUTORY_LINE_REGEX.test(cleaned)) return true;
  if (CATEGORY_DESCRIPTOR_REGEX.test(cleaned)) return true;

  // Symbol-to-character ratio check (> 30% non-alphanumeric across non-space chars)
  const nonSpace = cleaned.replace(/\s+/g, "");
  const nonAlnumCount = (nonSpace.match(/[^A-Za-z0-9'&-]/g) || []).length;
  if (nonSpace.length > 0 && nonAlnumCount / nonSpace.length > 0.3) {
    return true;
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  // Multiple isolated single-letter tokens (e.g. "A A", "x y z")
  const isolatedSingleAlpha = tokens.filter((t) => /^[A-Za-z]$/.test(t) && t.toLowerCase() !== "n");
  if (isolatedSingleAlpha.length >= 2) return true;

  // Mixed lowercase short fragments + isolated short junk tokens (e.g. "PepsiCo A A pe Ekg 04")
  const noisyShortTokens = tokens.filter((t) => {
    const low = t.toLowerCase();
    if (ALLOWED_SHORT_TOKENS.has(low)) return false;
    if (/^[a-z]{1,2}$/.test(t)) return true;
    if (/^\d{1,2}$/.test(t)) return true;
    // Erratic mixed case like "Ekg" (not all upper, not common brand like Lay's / PepsiCo)
    if (t.length <= 3 && /[A-Z]/.test(t) && /[a-z]/.test(t) && !/^(?:Lay|New|Hot|Red|Veg)$/i.test(t)) {
      return true;
    }
    return false;
  });

  if (tokens.length >= 3 && noisyShortTokens.length >= 2 && noisyShortTokens.length / tokens.length >= 0.38) {
    return true;
  }

  // Must contain at least one clean dictionary-like word (3+ letters)
  const alphaWords = tokens.filter((t) => /^[A-Za-z][A-Za-z'’-]{2,}$/.test(t));
  if (alphaWords.length === 0) return true;

  // Reject pure 1-2 short nonsense words with no vowels (e.g. "rs REY" without long word)
  if (
    tokens.length <= 2 &&
    tokens.every((t) => t.length <= 3) &&
    !/^(?:lay'?s|oreo|amul|tata|itc)$/i.test(cleaned)
  ) {
    return true;
  }

  return false;
}

/**
 * Scores a front-panel line for brand/product-title candidacy using OCR cleanliness and font size.
 */
export function scoreTextQuality(raw: string, lineHeight = 20, confidence = 0.7): number {
  if (isGarbledOcrText(raw)) return -100;
  const cleaned = cleanOcrLine(raw);
  const tokens = cleaned.split(/\s+/);
  const cleanWords = tokens.filter((t) => /^[A-Za-z][A-Za-z'’-]{2,}$/.test(t));
  const brandBonus = BRAND_RULES.some((r) => r.pattern.test(cleaned)) ? 25 : 0;
  const flavorBonus = /(?:cream\s*&\s*onion|magic\s*masala|american\s*style|classic|salted|tomato|potato\s*chips|chili|cheese)/i.test(
    cleaned
  )
    ? 30
    : 0;
  const corporatePenalty = /\b(?:pepsico|holdings|pvt\.?\s*ltd)\b/i.test(cleaned) ? -40 : 0;
  const sizeBonus = Math.min(40, lineHeight * 0.45);
  return (
    cleanWords.length * 10 +
    brandBonus +
    flavorBonus +
    corporatePenalty +
    sizeBonus +
    confidence * 20
  );
}

// ─── Spatial Row Clustering ───────────────────────────────────────────────────

/**
 * Groups spatial OCR lines within each panel into horizontal table/reading rows
 * based on vertical center alignment (`yCenter`). Preserves left-to-right column order.
 */
export function clusterLinesIntoTableRows(lines: SpatialOcrLine[]): ClusteredTableRow[] {
  if (lines.length === 0) return [];

  // Separate by panel first so panels never interleave rows
  const byPanel = new Map<string, SpatialOcrLine[]>();
  for (const line of lines) {
    const arr = byPanel.get(line.panel) || [];
    arr.push(line);
    byPanel.set(line.panel, arr);
  }

  const allRows: ClusteredTableRow[] = [];

  for (const [panel, pLines] of byPanel.entries()) {
    // Keep rotated vertical-strip lines isolated so their tall bounding boxes
    // never merge with horizontal table/declaration lines.
    const horizontalLines: SpatialOcrLine[] = [];
    const rotatedLines: SpatialOcrLine[] = [];
    for (const line of pLines) {
      const boxW = Math.max(1, line.bbox.x1 - line.bbox.x0);
      const boxH = Math.max(1, line.bbox.y1 - line.bbox.y0);
      if (line.isRotatedStrip || boxH > boxW * 1.35) {
        rotatedLines.push(line);
      } else {
        horizontalLines.push(line);
      }
    }

    const sorted = [...horizontalLines].sort((a, b) => {
      const cyA = (a.bbox.y0 + a.bbox.y1) * 0.5;
      const cyB = (b.bbox.y0 + b.bbox.y1) * 0.5;
      return cyA - cyB || a.bbox.x0 - b.bbox.x0;
    });

    const rows: ClusteredTableRow[] = [];
    for (const line of sorted) {
      const lineCy = (line.bbox.y0 + line.bbox.y1) * 0.5;
      const lineH = Math.max(8, line.bbox.y1 - line.bbox.y0);

      // Attach to last matching horizontal band if vertical overlap/proximity holds
      let matchedRow: ClusteredTableRow | null = null;
      for (let i = rows.length - 1; i >= Math.max(0, rows.length - 4); i--) {
        const candidate = rows[i];
        const avgRowH =
          candidate.lines.reduce((acc, l) => acc + Math.max(8, l.bbox.y1 - l.bbox.y0), 0) /
          candidate.lines.length;
        const yTol = Math.max(10, Math.min(lineH, avgRowH) * 0.65);
        if (Math.abs(candidate.cy - lineCy) <= yTol) {
          matchedRow = candidate;
          break;
        }
      }

      if (matchedRow) {
        matchedRow.lines.push(line);
        matchedRow.cy =
          matchedRow.lines.reduce((acc, l) => acc + (l.bbox.y0 + l.bbox.y1) * 0.5, 0) /
          matchedRow.lines.length;
      } else {
        rows.push({
          panel,
          dbPanel: line.dbPanel,
          cy: lineCy,
          rowText: line.text,
          lines: [line],
        });
      }
    }

    for (const row of rows) {
      row.lines.sort((a, b) => a.bbox.x0 - b.bbox.x0);
      row.rowText = row.lines
        .map((l) => l.text.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      allRows.push(row);
    }

    // Preserve rotated vertical strip lines individually in column/top-to-bottom order
    const sortedRotated = [...rotatedLines].sort((a, b) => {
      const xBandA = Math.round(a.bbox.x0 / 30);
      const xBandB = Math.round(b.bbox.x0 / 30);
      return xBandA - xBandB || a.bbox.y0 - b.bbox.y0;
    });
    for (const rLine of sortedRotated) {
      const clean = rLine.text.trim();
      if (!clean) continue;
      allRows.push({
        panel,
        dbPanel: rLine.dbPanel,
        cy: (rLine.bbox.y0 + rLine.bbox.y1) * 0.5,
        rowText: clean,
        lines: [rLine],
      });
    }
  }

  return allRows;
}

// ─── Date, Batch, FSSAI, Net Quantity & Address Helpers ───────────────────────

function sanitizeManufacturerAddress(raw: string): string {
  return raw
    .replace(/[\\|]+/g, " ")
    .replace(/\s*\.\s*,/g, ",")
    .replace(/,{2,}/g, ",")
    .replace(/^[\s,.;:\-]+|[\s,.;:\-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCompactDate(token: string): string {
  const clean = token.trim();
  const sixDigit = clean.match(/^(\d{2})(\d{2})(\d{2})$/);
  if (sixDigit) {
    const day = Number(sixDigit[1]);
    const mon = Number(sixDigit[2]);
    const yr = 2000 + Number(sixDigit[3]);
    if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12 && yr >= 2015 && yr <= 2040) {
      return `${sixDigit[1]}/${sixDigit[2]}/${sixDigit[3]}`;
    }
  }
  return clean.replace(/\s*([/.\-])\s*/g, "$1");
}

function parseComparableDateMs(dateStr: string): number | null {
  const buildCheckedUtc = (day: number, mon: number, yr: number): number | null => {
    if (yr < 2015 || yr > 2040 || mon < 1 || mon > 12 || day < 1 || day > 31) {
      return null;
    }
    const ms = Date.UTC(yr, mon - 1, day);
    const dt = new Date(ms);
    if (dt.getUTCFullYear() !== yr || dt.getUTCMonth() !== mon - 1 || dt.getUTCDate() !== day) {
      return null;
    }
    return ms;
  };

  const dmy = dateStr.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const mon = Number(dmy[2]);
    let yr = Number(dmy[3]);
    if (yr < 100) yr += 2000;
    return buildCheckedUtc(day, mon, yr);
  }
  const six = dateStr.match(/^(\d{2})(\d{2})(\d{2})$/);
  if (six) {
    return buildCheckedUtc(Number(six[1]), Number(six[2]), 2000 + Number(six[3]));
  }
  return null;
}

const BATCH_PROSE_WORDS_REGEX =
  /\b(number|where|denotes|symbol|match|character|palmolein|rice|bran|oil|see|pack|below|above|printed|manufacturer|taxes|incl|serves|price|weight)\b/i;

/**
 * Mandatory validator for extracted batch/lot codes.
 * Rejects English prose phrases, pure dates, prices, unit weights, and 13/14-digit barcodes/FSSAI numbers.
 */
export function isValidBatchCode(candidate: string): boolean {
  const cleaned = candidate.replace(/^[\s:;.,\-–—]+|[\s:;.,\-–—]+$/g, "").trim();
  if (cleaned.length < 3 || cleaned.length > 32) return false;

  const digitCount = (cleaned.match(/\d/g) || []).length;
  if (digitCount < 2) return false;

  if (BATCH_PROSE_WORDS_REGEX.test(cleaned)) return false;

  // Reject pure calendar dates, prices, unit weights, and 13/14-digit barcodes/FSSAI numbers
  if (/^\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}$/.test(cleaned)) return false;
  if (/^(?:₹|rs\.?|inr)\s*\d/i.test(cleaned)) return false;
  if (/^\d{13,14}$/.test(cleaned.replace(/\s+/g, ""))) return false;
  if (/^\d+(?:\.\d+)?\s*(?:g|gm|gms|kg|ml|l|mg|kcal|cal|kj)$/i.test(cleaned)) return false;
  if (/^(?:mrp|usp|pkd|mfd|mfg|use\s*by|exp|expiry|best\s*before)$/i.test(cleaned)) return false;

  return true;
}

function stripBatchProseSentences(s: string): string {
  return s
    .replace(/[^\n.]*(?:last\s+character\s+of\s+batch\s+number|where\s+[^\n.]*denotes|symbol[^\n.]*batch)[^\n.]*/gi, " ")
    .replace(/match\s+the\s+symbol[^\n.]*/gi, " ");
}

interface FssaiCandidate {
  digits: string;
  panel: PanelSource;
  isPlant: boolean;
  plantCode: string | null;
  nearCorporateKeyword: boolean;
  hasValidPrefix: boolean;
  isCentral100: boolean;
}

function normalizeFssaiDigits(raw: string): string | null {
  const actualDigits = (raw.match(/\d/g) || []).length;
  if (actualDigits < 9) return null;
  const normalized = raw
    .replace(/[OQD]/g, "0")
    .replace(/o/g, "0")
    .replace(/[Il|]/g, "1")
    .replace(/S/g, "5")
    .replace(/B/g, "8")
    .replace(/G/g, "6");
  return /^\d{14}$/.test(normalized) ? normalized : null;
}

function isValidIndianFssaiPrefix(digits14: string): boolean {
  const prefix = Number(digits14.slice(0, 3));
  return prefix === 100 || (prefix >= 101 && prefix <= 136) || (prefix >= 200 && prefix <= 236);
}

function collectFssaiCandidates(
  panelSources: Array<{ panel: PanelSource; text: string }>
): FssaiCandidate[] {
  const candidates: FssaiCandidate[] = [];
  const seenKey = new Set<string>();

  const recordCandidate = (
    digits: string,
    panel: PanelSource,
    fullText: string,
    matchIndex: number
  ) => {
    const lead45 = fullText.slice(Math.max(0, matchIndex - 45), matchIndex);
    const lead220 = fullText.slice(Math.max(0, matchIndex - 220), matchIndex);

    const plantMatch = lead45.match(
      /\b(N[1-9])\s*[:.\-]?\s*(?:Lic\.?\s*No\.?\s*|License\s*No\.?\s*)?$/i
    );
    const widerPlantMatch = lead45.match(/\b(N[1-9])\s*[:.\-]\s*[^\d\n]{0,18}$/i);
    const explicitPlantCode = (plantMatch?.[1] || widerPlantMatch?.[1] || "").toUpperCase() || null;

    const multiPlantHeaderIdx = Math.max(
      lead220.search(/For\s+Manufacturer(?:'?s)?\s+Lic/i),
      lead220.search(/Manufacturer(?:'?s)?\s+Lic\.?\s*No/i)
    );
    const corporateOverrideIdx = Math.max(
      lead220.search(/(?:Mkt\.?\s*Lic|Marketed\s+by|Corporate\s+Office|Regd\.?\s*Office)/i)
    );
    const inMultiPlantTable =
      multiPlantHeaderIdx >= 0 && multiPlantHeaderIdx > corporateOverrideIdx;

    const isPlant = Boolean(explicitPlantCode) || inMultiPlantTable;
    const nearCorporateKeyword =
      /(?:fssai|lic\.?\s*no|license|mkt\.?|marketed\s+by|corporate|regd\.?\s*office|pvt\.?\s*ltd|holdings|limited)/i.test(
        lead45
      ) ||
      /(?:marketed\s+by|corporate|regd\.?\s*office|mkt\.?\s*lic)/i.test(lead220);

    const dedupId = `${panel}:${digits}:${isPlant ? explicitPlantCode || "plant" : "corp"}`;
    if (seenKey.has(dedupId)) return;
    seenKey.add(dedupId);

    candidates.push({
      digits,
      panel,
      isPlant,
      plantCode: explicitPlantCode,
      nearCorporateKeyword,
      hasValidPrefix: isValidIndianFssaiPrefix(digits),
      isCentral100: digits.startsWith("100"),
    });
  };

  for (const src of panelSources) {
    if (!src.text) continue;

    // 1. Labeled spans with targeted OCR digit normalization
    const labeledRegex =
      /(?:FSSAI|Mkt\.?\s*Lic\.?\s*No\.?|Lic\.?\s*No\.?|License\s*No\.?)[:.\s#-]*([0-9OQDIL|SBGo]{14})(?!\d)/gi;
    for (const m of src.text.matchAll(labeledRegex)) {
      const normalized = normalizeFssaiDigits(m[1]);
      if (!normalized) continue;
      const idx = (m.index ?? 0) + m[0].indexOf(m[1]);
      recordCandidate(normalized, src.panel, src.text, idx);
    }

    // 2. Standalone 14-digit spans across the panel
    for (const m of src.text.matchAll(/\b(\d{14})\b/g)) {
      const digits = m[1];
      recordCandidate(digits, src.panel, src.text, m.index ?? 0);
    }
  }

  return candidates;
}

function selectPrimaryFssai(candidates: FssaiCandidate[]): FssaiCandidate | null {
  const nonPlant = candidates.filter((c) => !c.isPlant);
  if (nonPlant.length > 0) {
    // Priority 1: Non-plant 100... near corporate/FSSAI keywords, then any non-plant 100...
    const p1Kw = nonPlant.find((c) => c.isCentral100 && c.nearCorporateKeyword);
    if (p1Kw) return p1Kw;
    const p1 = nonPlant.find((c) => c.isCentral100);
    if (p1) return p1;

    // Priority 2: Non-plant valid Indian FSSAI state prefix (101-136, 200-236)
    const p2Kw = nonPlant.find((c) => c.hasValidPrefix && c.nearCorporateKeyword);
    if (p2Kw) return p2Kw;
    const p2 = nonPlant.find((c) => c.hasValidPrefix);
    if (p2) return p2;

    return nonPlant[0];
  }

  // Priority 3: Only if zero non-plant licenses exist anywhere on the pack, fall back to a valid 100... plant license
  const plant100 = candidates.find((c) => c.isPlant && c.isCentral100);
  if (plant100) return plant100;
  const plantValid = candidates.find((c) => c.isPlant && c.hasValidPrefix);
  return plantValid || candidates[0] || null;
}

// ─── Section Splitter (for flattened text or fallback) ────────────────────────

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

// ─── Spatial Bounding-Box & Calibrated Confidence Lookup ──────────────────────

function findSpatialMatch(
  val: string | null,
  panelSource: PanelSource,
  panelRecords?: PanelSpatialRecord[],
  keyHint?: string
): {
  bounding_box?: [number, number, number, number];
  confidence?: number;
} {
  if (!val || !panelRecords || panelRecords.length === 0) return {};

  const searchOrder =
    panelSource !== "unknown"
      ? panelRecords.filter(
          (p) => p.dbPanel === panelSource || p.panel === panelSource || p.panel === "full_pack"
        )
      : panelRecords;
  if (searchOrder.length === 0) return {};

  const tokens = val
    .toLowerCase()
    .replace(/[₹.,:;()◊]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 5);

  const keyTokens = keyHint
    ? keyHint.toLowerCase().replace(/_/g, " ").split(/\s+/).filter((t) => t.length >= 3)
    : [];

  let bestRec: PanelSpatialRecord | null = null;
  let bestLines: SpatialOcrLine[] = [];
  let bestMatchScore = 0;

  for (const rec of searchOrder) {
    const lineScores = rec.lines
      .map((line) => {
        const lt = line.text.toLowerCase().replace(/[₹.,:;()◊]/g, " ");
        const compactLine = lt.replace(/\s+/g, "");
        const compactVal = val.toLowerCase().replace(/[₹.,:;()◊\s]/g, "");
        const compactLineNoSep = compactLine.replace(/[/\-]/g, "");
        const compactValNoSep = compactVal.replace(/[/\-]/g, "");

        let hits = 0;
        if (compactVal.length >= 4 && compactLine.includes(compactVal)) {
          hits += 5;
        } else if (compactValNoSep.length >= 4 && compactLineNoSep.includes(compactValNoSep)) {
          hits += 4.5;
        }
        for (const tok of tokens) {
          if (lt.includes(tok)) hits += 2;
        }
        for (const kt of keyTokens) {
          if (lt.includes(kt)) hits += 0.5;
        }
        return { line, hits };
      })
      .filter((x) => x.hits >= 1.5);

    if (lineScores.length === 0) continue;
    lineScores.sort((a, b) => b.hits - a.hits);
    const totalHits = lineScores.slice(0, 3).reduce((acc, x) => acc + x.hits, 0);

    if (totalHits > bestMatchScore) {
      bestMatchScore = totalHits;
      bestRec = rec;
      // Only take top matching cluster (keep bbox tight!)
      bestLines = lineScores.slice(0, 2).map((x) => x.line);
    }
  }

  if (!bestRec || bestLines.length === 0) return {};

  const x0 = Math.min(...bestLines.map((l) => l.bbox.x0));
  const y0 = Math.min(...bestLines.map((l) => l.bbox.y0));
  const x1 = Math.max(...bestLines.map((l) => l.bbox.x1));
  const y1 = Math.max(...bestLines.map((l) => l.bbox.y1));

  const calibratedConf =
    bestLines.reduce((acc, l) => acc + Math.max(0, Math.min(1, l.confidence)), 0) /
    bestLines.length;

  return {
    bounding_box: [
      Math.max(0, Math.min(1000, Math.round((y0 / Math.max(1, bestRec.height)) * 1000))),
      Math.max(0, Math.min(1000, Math.round((x0 / Math.max(1, bestRec.width)) * 1000))),
      Math.max(0, Math.min(1000, Math.round((y1 / Math.max(1, bestRec.height)) * 1000))),
      Math.max(0, Math.min(1000, Math.round((x1 / Math.max(1, bestRec.width)) * 1000))),
    ],
    confidence: Math.max(0, Math.min(0.99, calibratedConf)),
  };
}

// ─── Core Field Extractor ─────────────────────────────────────────────────────

/**
 * Extracts structured compliance & consumer fields from spatial OCR results or raw panel-tagged text.
 */
export function extractFieldsFromSpatialOcr(
  rawText: string,
  avgConfidence: number,
  context: OfflineParseContext = {}
): {
  fields: ParsedField[];
  reviewFlags: string[];
  brand?: string | null;
  vegStatus?: "veg" | "non_veg" | "uncertain";
} {
  // Reconstruct clean table-aware text if spatial records are provided
  let structuredText = rawText;
  if (context.panelRecords && context.panelRecords.length > 0 && !rawText.trim()) {
    const parts: string[] = [];
    for (const rec of context.panelRecords) {
      const rows = clusterLinesIntoTableRows(rec.lines);
      const panelText = rows.map((r) => r.rowText).join("\n") || rec.rawText;
      parts.push(`--- ${rec.panel.toUpperCase()} ---\n${panelText}`);
    }
    structuredText = parts.join("\n");
  }

  const sections = splitOcrByPanel(structuredText);
  const text = sections.allText;
  const fields: ParsedField[] = [];
  const reviewFlags: string[] = [];

  // Normalize avgConfidence (accept both 0..1 and 0..100 safely)
  const pctConf = avgConfidence <= 1 && avgConfidence > 0 ? avgConfidence * 100 : avgConfidence;
  const baseConf = pctConf <= 0 ? 0 : Math.max(0, Math.min(pctConf / 100, 0.95));
  const confThreshold = 0.6;

  function addField(
    rawKey: string,
    value: string | null,
    unit: string | null,
    panel: PanelSource,
    overrideConf?: number
  ) {
    const key = canonicalizeFieldKey(rawKey);
    const spatial = value
      ? findSpatialMatch(value, panel, context.panelRecords, key)
      : {};
    // Preserve true calibrated line confidence; fall back to baseConf only when no spatial match exists
    const conf = value
      ? (overrideConf ?? spatial.confidence ?? baseConf)
      : 0;
    const status: ParsedField["status"] =
      !value ? "missing" : conf < confThreshold ? "uncertain" : "ok";
    if (status === "uncertain" || status === "missing") {
      reviewFlags.push(key);
    }
    fields.push({
      key,
      value,
      unit,
      confidence: conf,
      status,
      panel_source: panel,
      ...(spatial.bounding_box ? { bounding_box: spatial.bounding_box } : {}),
    });
  }

  // --- Barcode hint check ---
  const cleanContextBarcode = context.barcode?.replace(/[^0-9]/g, "") || "";
  const barcodeHint = cleanContextBarcode
    ? BARCODE_BRAND_HINTS.find((h) => cleanContextBarcode.startsWith(h.prefixOrExact))
    : undefined;

  // --- Brand Resolution (prefer consumer trademark over corporate parent) ---
  const detectBrandInText = (haystack: string): string | null => {
    for (const rule of BRAND_RULES) {
      if (rule.pattern.test(haystack)) return rule.canonical;
    }
    return null;
  };

  const detectedBrand =
    context.brandHint ||
    detectBrandInText(sections.frontText) ||
    detectBrandInText(sections.fullPackText) ||
    detectBrandInText(text) ||
    barcodeHint?.brand ||
    (/\bPEPSICO\b/i.test(text) ? "PepsiCo" : null);

  if (detectedBrand) {
    addField("brand", detectedBrand, null, "front");
  }

  // --- Category (Proprietary Food descriptor belongs strictly to category) ---
  const proprietaryMatch = text.match(
    /(?:PROPRIETARY\s+FOOD|FOOD\s+CATEGORY)[:\- \t]+([A-Z0-9][A-Za-z0-9 ,&().\-]{3,60})/i
  );
  if (proprietaryMatch?.[1]) {
    addField("category", cleanOcrLine(proprietaryMatch[1]), null, "declaration");
  }

  // --- Product Name Resolution (Font Height + Clean Quality Score + Anti-Garbage Filter) ---
  const frontSpatialLines: SpatialOcrLine[] = [];
  if (context.panelRecords) {
    for (const rec of context.panelRecords) {
      if (rec.dbPanel === "front" || rec.panel === "front" || rec.panel === "full_pack") {
        frontSpatialLines.push(...rec.lines);
      }
    }
  }

  const candidateLineObjects: Array<{ text: string; score: number; y0: number }> = [];
  if (frontSpatialLines.length > 0) {
    const clusteredFront = clusterLinesIntoTableRows(frontSpatialLines);
    for (const row of clusteredFront) {
      const cleaned = cleanOcrLine(row.rowText);
      if (isGarbledOcrText(cleaned)) continue;
      const maxH = Math.max(...row.lines.map((l) => l.bbox.y1 - l.bbox.y0), 18);
      const minY = Math.min(...row.lines.map((l) => l.bbox.y0));
      const meanC =
        row.lines.reduce((acc, l) => acc + l.confidence, 0) / Math.max(1, row.lines.length);
      const s = scoreTextQuality(cleaned, maxH, meanC);
      if (s > 0) {
        candidateLineObjects.push({ text: cleaned, score: s, y0: minY });
      }
    }
    candidateLineObjects.sort((a, b) => b.score - a.score);
  } else {
    const primaryFrontSource = sections.frontText.trim() || sections.fullPackText.trim();
    const lines = primaryFrontSource
      .split("\n")
      .map(cleanOcrLine)
      .filter((l) => !isGarbledOcrText(l));
    for (let i = 0; i < lines.length; i++) {
      const s = scoreTextQuality(lines[i], Math.max(16, 40 - i * 4), baseConf || 0.7);
      if (s > 0) candidateLineObjects.push({ text: lines[i], score: s, y0: i * 50 });
    }
  }

  const flavorMatch = (sections.frontText || sections.fullPackText || text).match(
    /((?:AMERICAN\s+STYLE|CLASSIC\s+SALTED|INDIA'?S\s+MAGIC\s+MASALA|MAGIC\s+MASALA|SPANISH\s+TOMATO\s+TANGO|HOT\s+'?N'?\s+SWEET|WEST\s+INDIES|CREAM\s*&\s*ONION|SIZZLING\s+HOT)[A-Za-z0-9\s&'\-]{0,50})/i
  );

  let detectedProductName: string | null = null;
  if (candidateLineObjects.length > 0) {
    // Pick top 2 cleanest/largest front lines, then restore top-to-bottom reading order
    const topObjs = candidateLineObjects
      .filter((c) => !/\bpepsico\b/i.test(c.text))
      .slice(0, 2)
      .sort((a, b) => a.y0 - b.y0);
    const topLines = topObjs.map((c) => c.text);

    // Preserve natural reading order if top 2 both came from frontLines
    const deduped: string[] = [];
    for (const line of topLines) {
      if (!deduped.some((d) => d.toLowerCase().includes(line.toLowerCase()))) {
        deduped.push(line);
      }
    }
    const combinedFront = deduped.join(" ").replace(/\s+/g, " ").trim();
    if (combinedFront && !isGarbledOcrText(combinedFront)) {
      if (
        detectedBrand &&
        detectedBrand !== "PepsiCo" &&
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
    if (!isGarbledOcrText(cleanFlavor)) {
      detectedProductName =
        detectedBrand &&
        detectedBrand !== "PepsiCo" &&
        !cleanFlavor.toLowerCase().includes(detectedBrand.toLowerCase())
          ? `${detectedBrand} ${cleanFlavor}`
          : cleanFlavor;
    }
  }

  if (!detectedProductName) {
    // Try multi-panel clean line fallback (never using garbled text or taglines)
    const fallbackLines = text
      .split("\n")
      .map(cleanOcrLine)
      .filter(
        (l) =>
          l.length >= 10 &&
          !isGarbledOcrText(l) &&
          !/\b(?:pepsico|holdings|gurugram|haryana|pin|india)\b/i.test(l)
      );
    detectedProductName = fallbackLines[0] || null;
  }

  if (!detectedProductName && barcodeHint?.productName) {
    detectedProductName = barcodeHint.productName;
  } else if (!detectedProductName && detectedBrand && detectedBrand !== "PepsiCo") {
    detectedProductName = detectedBrand;
  }

  addField("product_name", detectedProductName, null, "front");

  // Collect rotated statutory strip lines across any panel (e.g., Nutrition Panel 3 or Declaration Panel 4)
  const rotatedStripText = (context.panelRecords || [])
    .flatMap((rec) => rec.lines.filter((l) => l.isRotatedStrip).map((l) => l.text))
    .filter(Boolean)
    .join("\n");

  // --- MRP (Fix 4: Rupee OCR artifacts, multi-line statutory strip, front-panel fallback) ---
  const statutoryPrimary = [rotatedStripText, sections.declarationText, sections.fullPackText]
    .filter(Boolean)
    .join("\n");
  const mrpSources = [statutoryPrimary, text].filter(Boolean);
  const mrpLabeledRegex =
    /(?:M\.?R\.?P\.?|Maximum\s+Retail\s+Price|MARR?S|VRP|MRB)(?![A-Za-z])[\s.,:\-]{0,12}(?:(?:Rs\.?|INR|[₹?€FR]|3(?=\s+\d))[\s.,:\-]{0,6})?(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?(?![\s]*(?:per|\/)\s*(?:g|gm|gms|kg|ml|l|unit|pc)\b)/i;
  const mrpStandaloneInclRegex =
    /\b(\d{1,5}(?:\.\d{1,2})?)\s*\/-\s*\(?\s*INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i;
  const mrpCurrencyInclRegex =
    /(?:Rs\.?|INR|[₹?€])\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-|\.)?\s*\(?\s*INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i;

  let mrpMatchVal: string | null = null;
  let mrpPanel: PanelSource = "declaration";

  for (const src of mrpSources) {
    const m =
      src.match(mrpLabeledRegex) ||
      src.match(mrpCurrencyInclRegex) ||
      src.match(mrpStandaloneInclRegex);
    if (m?.[1]) {
      mrpMatchVal = m[1].replace(/,/g, "");
      break;
    }
  }

  if (!mrpMatchVal && sections.frontText) {
    const frontPriceMatch = sections.frontText.match(
      /(?:₹|Rs\.?|INR)\s*(\d{1,4}(?:\.\d{1,2})?)\b(?!\s*(?:per|\/)\s*(?:g|gm|gms|kg|ml|l|unit|pc)\b)/i
    );
    if (frontPriceMatch?.[1] && parseFloat(frontPriceMatch[1]) >= 1) {
      mrpMatchVal = frontPriceMatch[1].replace(/,/g, "");
      mrpPanel = "front";
    }
  }

  if (mrpMatchVal) {
    const hasIncl = /INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i.test(statutoryPrimary || text);
    addField(
      "mrp",
      hasIncl ? `₹${mrpMatchVal} (incl. of all taxes)` : `₹${mrpMatchVal}`,
      null,
      mrpPanel
    );
  } else {
    addField("mrp", null, null, "declaration");
  }

  // --- Unit Sale Price (USP) ---
  const uspSearchOrder = [statutoryPrimary, text].filter(Boolean);
  let uspMatch: RegExpMatchArray | null = null;
  for (const src of uspSearchOrder) {
    uspMatch =
      src.match(
        /(?:UNIT\s*SALE\s*PRICE|USP)[:\s(\n]{0,10}(?:(?:Rs\.?|INR|[₹?€FR])[\s.,:\-]{0,4})?(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER|\/)\s*(g|kg|ml|l|unit|pc)\b/i
      ) ||
      src.match(
        /(?:Rs\.?|INR|₹)\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER|\/)\s*(g|kg|ml|l|unit|pc)\b/i
      ) ||
      src.match(
        /\(?\s*(?:Rs\.?|INR|[₹?€FR])?\s*(0\.\d{1,2}|\d+\.\d{2})\s*(?:PER|\/)\s*(g|kg|ml|l)\s*\)?/i
      );
    if (uspMatch) break;
  }
  if (uspMatch) {
    addField(
      "unit_sale_price",
      `₹${uspMatch[1]} per ${uspMatch[2].toLowerCase()}`,
      null,
      "declaration"
    );
  }

  // --- Net Quantity (Fix 3: strict unit validation, "<number> <unit>" normalization, zero nutrition contamination) ---
  const normalizeNetUnit = (u: string): string =>
    u
      .toLowerCase()
      .replace(/^gm$|^gms$/, "g")
      .replace(/^ltr$|^litre$/, "l")
      .replace(/^pieces?$|^pcs?$|^nos?$|^units?$/, "count");

  const formatNormalizedQty = (numStr: string, rawUnit: string): { value: string; unit: string } | null => {
    const n = parseFloat(numStr);
    if (!Number.isFinite(n) || n <= 0) return null;
    const unit = normalizeNetUnit(rawUnit);
    const displayUnit = unit === "count" ? "pcs" : unit;
    const cleanNum = numStr.replace(/\.0+$/, "");
    return { value: `${cleanNum} ${displayUnit}`, unit };
  };

  const stripNutritionAmounts = (s: string) =>
    s
      .replace(
        /(?:NO\.?\s*OF\s*SERV(?:ES|INGS)|SERV(?:E|ING)\s*SIZE|PER\s*PACK|PER\s*\d+\s*(?:g|ml)|APPRO[X.]*)[^\n]{0,40}/gi,
        " "
      )
      .replace(
        /(?:Energy|Protein|Carbohydrate|Total\s*Sugars?|Added\s*Sugars?|Sugars?|Total\s*Fat|Saturated\s*Fat|Trans\s*Fat|Sodium|Dietary\s*Fib(?:re|er)|Cholesterol)[^\n]{0,40}/gi,
        " "
      )
      .replace(/\b100\s*(?:g|ml)\b/gi, " ");

  const parseExplicitNetQty = (
    src: string
  ): { value: string; unit: string } | null => {
    if (!src) return null;
    // Bonus pack with explicit total: "Net Weight: 48 g + 10 g = 58 g"
    const bonusWithTotal = src.match(
      /Net\s*(?:Wt|Weight|Qty|Quantity|Content)\.?\s*[:\-]?\s*\n?\s*\d+(?:\.\d+)?\s*(?:g|gm|gms|kg|ml|l)?\s*\+\s*\d+(?:\.\d+)?\s*(?:g|gm|gms|kg|ml|l)?\s*=\s*(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?|units?)\b/i
    );
    if (bonusWithTotal) {
      return formatNormalizedQty(bonusWithTotal[1], bonusWithTotal[2]);
    }

    // Bonus pack without "=": "Net Weight: 48 g + 10 g"
    const bonusPair = src.match(
      /Net\s*(?:Wt|Weight|Qty|Quantity|Content)\.?\s*[:\-]?\s*\n?\s*(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l)?\s*\+\s*(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?|units?)\b/i
    );
    if (bonusPair) {
      const a = parseFloat(bonusPair[1]);
      const b = parseFloat(bonusPair[3]);
      const u1 = normalizeNetUnit(bonusPair[2] || bonusPair[4]);
      const u2 = normalizeNetUnit(bonusPair[4]);
      if (Number.isFinite(a) && Number.isFinite(b) && u1 === u2) {
        const sumStr = Number.isInteger(a + b) ? String(a + b) : (a + b).toFixed(1).replace(/\.0$/, "");
        return formatNormalizedQty(sumStr, bonusPair[4]);
      }
    }

    // Standard explicit Net Wt / Net Weight / Net Qty (same-line or next-line)
    const explicit = src.match(
      /Net\s*(?:Wt|Weight|Qty|Quantity|Content)\.?\s*[:\-]?\s*(?:\n\s*)?(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?|units?)\b/i
    );
    if (explicit) {
      return formatNormalizedQty(explicit[1], explicit[2]);
    }

    return null;
  };

  const parseStandaloneNetQty = (src: string): { value: string; unit: string } | null => {
    if (!src) return null;
    const cleaned = stripNutritionAmounts(src);
    for (const m of cleaned.matchAll(/\b(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l)\b/gi)) {
      const idx = m.index ?? 0;
      const before = cleaned.slice(Math.max(0, idx - 24), idx);
      const after = cleaned.slice(idx + m[0].length, idx + m[0].length + 20);
      if (/(?:per|\/|serve|serving|usp|₹|rs\.?|inr|price)\s*$/i.test(before)) continue;
      if (/^\s*(?:per|\/|serve|serving)\b/i.test(after)) continue;

      const val = parseFloat(m[1]);
      const unit = normalizeNetUnit(m[2]);
      if (!Number.isFinite(val) || val <= 0) continue;
      // Reject implausible tiny values (e.g. 2.1 g sugar, 2 g) & bare 100 g unless explicitly labeled NET WT
      if (unit === "g" && (val < 5 || val === 100)) continue;
      if (unit === "ml" && (val < 10 || val === 100)) continue;

      return formatNormalizedQty(m[1], m[2]);
    }
    return null;
  };

  const netQtyPriority1 =
    parseExplicitNetQty(sections.frontText) ||
    parseExplicitNetQty(sections.declarationText) ||
    parseExplicitNetQty(sections.fullPackText) ||
    parseExplicitNetQty(sections.ingredientsText);

  const netQtyResult =
    netQtyPriority1 ||
    parseStandaloneNetQty(sections.frontText) ||
    parseStandaloneNetQty(sections.declarationText) ||
    parseStandaloneNetQty(sections.fullPackText);

  const netQtyPanel: PanelSource = sections.frontText.trim()
    ? "front"
    : sections.declarationText.trim()
      ? "declaration"
      : "front";

  if (netQtyResult) {
    addField("net_quantity", netQtyResult.value, netQtyResult.unit, netQtyPanel);
  } else {
    addField("net_quantity", null, null, "front");
  }

  const serveSizeMatch = text.match(/SERV(?:E|ING)\s*SIZE[:\s]*(\d+(?:\.\d+)?\s*(?:g|ml))/i);
  if (serveSizeMatch) {
    addField("serving_size", serveSizeMatch[1], null, "nutrition");
  }

  // --- FSSAI License Collection (Fix 1: scan all panels, classify plant N1-N9 vs corporate) ---
  const fssaiPanelSources: Array<{ panel: PanelSource; text: string }> = [
    { panel: "declaration", text: sections.declarationText },
    { panel: "ingredients", text: sections.ingredientsText },
    { panel: "front", text: sections.frontText },
    { panel: "nutrition", text: sections.nutritionText },
    { panel: "declaration", text: sections.fullPackText },
  ];
  const fssaiCandidates = collectFssaiCandidates(fssaiPanelSources);
  const primaryFssai = selectPrimaryFssai(fssaiCandidates);
  const allFssaiDigitSet = new Set(fssaiCandidates.map((c) => c.digits));

  if (primaryFssai) {
    addField("fssai_license", primaryFssai.digits, null, primaryFssai.panel);
  } else {
    addField("fssai_license", null, null, "declaration");
  }

  // --- Barcode ---
  let textWithoutLic = text.replace(
    /(?:Lic[.,]?\s*No[.,]?|FSSAI|N[1-9]\s*[:.\-])[^\n]*/gi,
    " "
  );
  for (const licDigits of allFssaiDigitSet) {
    textWithoutLic = textWithoutLic.replace(new RegExp(licDigits, "g"), " ");
  }
  textWithoutLic = textWithoutLic.replace(/\b10[0-9]\d{11}\b/g, " ");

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

  // --- Manufacturer / Packer / Marketer Address (sanitized & multi-line merged) ---
  const declAndIngText = [sections.declarationText, sections.ingredientsText, text]
    .filter(Boolean)
    .join("\n");

  const addressBlockMatch = declAndIngText.match(
    /(PEPSICO\s+IND[^\n]*(?:\n(?!(?:Mkt\.?\s*Lic|N[1-5]\s*Lic|FSSAI|CALL\s*US|CONSUMER|MRP))[^\n]{4,80}){0,2}|[A-Z][A-Z0-9\s.,&\-]{4,80}(?:PVT\.?\s*LTD\.?|HOLDINGS|FOODS|INDUSTRIES)[^\n]*(?:\n(?!(?:Mkt\.?\s*Lic|N[1-5]\s*Lic|FSSAI|CALL\s*US|MRP))[^\n]*(?:PIN|INDIA|HARYANA|BENGALURU|MUMBAI|DELHI|\d{6})[^\n]*)?|\b[A-Z]{4,}\s*-\s*\d{6}[^\n]*)/i
  );
  const mfgMatch = declAndIngText.match(
    /\b(?:M(?:fg|ig|io)\.?|Manufactured|Packed|Marketed|Imported)\s*(?:&\s*(?:Mkt|Packed)\.?|by)?[:\s]+([^\n]{5,140}(?:\n[^\n]{5,100})?)/i
  );
  const rawMfg = mfgMatch?.[1] ? sanitizeManufacturerAddress(mfgMatch[1].replace(/\n/g, ", ")) : "";
  const rawAddr = addressBlockMatch?.[1]
    ? sanitizeManufacturerAddress(addressBlockMatch[1].replace(/\n/g, ", "))
    : "";
  const mfgVal =
    (rawAddr && rawAddr.length >= rawMfg.length ? rawAddr : rawMfg) ||
    rawAddr ||
    rawMfg ||
    null;
  addField("manufacturer_address", mfgVal, null, "declaration");

  // --- Customer Care ---
  const custCareParts: string[] = [];
  const phoneMatch = text.match(/\b(180\d[\s\-]?\d{2,4}[\s\-]?\d{3,5})\b/);
  const emailMatch = text.match(/\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b/i);
  const custLineMatch = text.match(
    /(?:Customer\s*Care|Consumer\s*(?:Care|Services|Complaints?|Helpline)|Toll\s*Free|CALL\s+US\s+AT|FEEDBACK)[:\s@]*([^\n]{5,100})/i
  );
  if (phoneMatch) custCareParts.push(phoneMatch[1].trim());
  if (emailMatch) custCareParts.push(emailMatch[1].trim());
  if (custCareParts.length === 0 && custLineMatch) custCareParts.push(cleanOcrLine(custLineMatch[1]));
  if (custCareParts.length > 0) {
    addField("customer_care", custCareParts.join(" | "), null, "declaration");
  }

  // --- Date of Manufacture & Use By / Best Before (Fix 5: multi-line + chronological 2-date pairing) ---
  let dateSource = [rotatedStripText, sections.declarationText, sections.fullPackText]
    .filter(Boolean)
    .join("\n") || text;
  dateSource = dateSource.replace(/\b\d{14}\b/g, " ").replace(/\b8\s*90\d{4}\s*\d{6}\b/g, " ");
  for (const licDigits of allFssaiDigitSet) {
    dateSource = dateSource.replace(new RegExp(licDigits, "g"), " ");
  }

  const sanitizedAllTextForDate = text
    .replace(/\b\d{14}\b/g, " ")
    .replace(/\b8\s*90\d{4}\s*\d{6}\b/g, " ");

  const fullSlashDatePattern =
    "(?:\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{2,4}|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*[\\s\\-]+\\d{2,4}|\\d{2}[/.\\-]20\\d{2})";

  const mfdUseByPair =
    dateSource.match(
      new RegExp(`(${fullSlashDatePattern})\\s*[&,/\\s]+\\s*(${fullSlashDatePattern})`, "i")
    ) ||
    sanitizedAllTextForDate.match(
      new RegExp(`(${fullSlashDatePattern})\\s*[&,/\\s]+\\s*(${fullSlashDatePattern})`, "i")
    );

  const domRegex =
    /(?:Date\s*of\s*(?:Mfg|Manufacturing|Manufacture|Packing|Pack)|Mfg\.?\s*(?:Dt|Date)|MFD|DOM|PKD|PACKED)(?:[.,:\s&A-Z]{0,20}?)(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*\s+\d{2,4}|\d{2}[/.\-]\d{2,4}|\b[0-3]\d[01]\d[2-3]\d\b)/i;
  const bbRegex =
    /(?:Best\s*Before|Exp(?:iry)?\.?\s*(?:Date)?|U[S5]E\s*BY|USEBY|\bBB\b)[.,:\s]*(?:&[A-Z.\s:]{0,16})?(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*\s+\d{2,4}|\d{2}[/.\-]\d{2,4}|\d+\s*(?:months?|days?|years?)\s*from\s*(?:mfg|manufacture|packing|packaging|pkd|dom))/i;

  const domMatch = dateSource.match(domRegex) || sanitizedAllTextForDate.match(domRegex);
  const bbMatch = dateSource.match(bbRegex) || sanitizedAllTextForDate.match(bbRegex);

  const validateDateCandidate = (raw?: string | null): string | null => {
    if (!raw) return null;
    const norm = normalizeCompactDate(raw);
    if (/^\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}$/.test(norm) || /^\d{6}$/.test(norm)) {
      return parseComparableDateMs(norm) !== null ? norm : null;
    }
    return norm;
  };

  let pairFirst = validateDateCandidate(mfdUseByPair?.[1]);
  let pairSecond = validateDateCandidate(mfdUseByPair?.[2]);

  if (pairFirst && pairSecond) {
    const ms1 = parseComparableDateMs(pairFirst);
    const ms2 = parseComparableDateMs(pairSecond);
    if (ms1 !== null && ms2 !== null && ms1 > ms2) {
      [pairFirst, pairSecond] = [pairSecond, pairFirst];
    }
  }

  // Chronological two-date statutory pairing across all valid full calendar dates in statutory/strip block
  const MAX_SHELF_LIFE_MS = 5 * 365.25 * 24 * 60 * 60 * 1000;
  const collectCalendarDates = (src: string) => {
    const map = new Map<number, { text: string; ms: number }>();
    for (const m of src.matchAll(/\b(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})\b/g)) {
      const norm = normalizeCompactDate(m[1]);
      const ms = parseComparableDateMs(norm);
      if (ms !== null && !map.has(ms)) {
        map.set(ms, { text: norm, ms });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.ms - b.ms);
  };

  let sortedStatutoryDates = collectCalendarDates(dateSource);
  if (sortedStatutoryDates.length < 2) {
    const allDates = collectCalendarDates(sanitizedAllTextForDate);
    if (allDates.length > sortedStatutoryDates.length) {
      sortedStatutoryDates = allDates;
    }
  }

  let chronoFirst: string | null = null;
  let chronoSecond: string | null = null;
  if (sortedStatutoryDates.length >= 2) {
    const earliest = sortedStatutoryDates[0];
    const latestValid = [...sortedStatutoryDates]
      .reverse()
      .find((d) => d.ms > earliest.ms && d.ms - earliest.ms <= MAX_SHELF_LIFE_MS);
    if (latestValid) {
      chronoFirst = earliest.text;
      chronoSecond = latestValid.text;
    } else {
      chronoFirst = earliest.text;
    }
  } else if (sortedStatutoryDates.length === 1) {
    chronoFirst = sortedStatutoryDates[0].text;
  }

  let domValue = validateDateCandidate(domMatch?.[1]) || pairFirst || chronoFirst;
  let bbValue = validateDateCandidate(bbMatch?.[1]);

  if (!bbValue || bbValue === domValue) {
    bbValue = pairSecond || chronoSecond || bbValue;
  }
  if (!domValue && chronoFirst && chronoSecond && bbValue === chronoSecond) {
    domValue = chronoFirst;
  }

  // Final chronological sanity check when both are calendar dates
  if (domValue && bbValue) {
    const dMs = parseComparableDateMs(domValue);
    const bMs = parseComparableDateMs(bbValue);
    if (dMs !== null && bMs !== null && dMs > bMs) {
      [domValue, bbValue] = [bbValue, domValue];
    }
  }

  addField("date_of_manufacture", domValue || null, null, "declaration");
  addField("best_before", bbValue || null, null, "declaration");

  // --- Batch Number (Fix 2: hard prose exclusion, isValidBatchCode, multi-line & plant-coded inkjet) ---
  const hasDeclOrNutrition = Boolean(
    sections.declarationText.trim() || sections.nutritionText.trim() || rotatedStripText.trim()
  );
  const rawBatchPool = hasDeclOrNutrition
    ? [rotatedStripText, sections.declarationText, sections.nutritionText, sections.fullPackText, sections.frontText]
        .filter(Boolean)
        .join("\n")
    : [sections.fullPackText, sections.frontText, sections.ingredientsText].filter(Boolean).join("\n") || text;

  let batchSearchText = stripBatchProseSentences(rawBatchPool)
    .replace(/\b\d{14}\b/g, " ")
    .replace(/\b8\s*90\d{4}\s*\d{6}\b/g, " ");
  for (const licDigits of allFssaiDigitSet) {
    batchSearchText = batchSearchText.replace(new RegExp(licDigits, "g"), " ");
  }

  const cleanBatchCandidate = (raw: string): string =>
    raw
      .replace(/\s*\/\s*/g, "/")
      .replace(/\s+/g, " ")
      .replace(/^[\s:;.,\-–—]+|[\s:;.,\-–—]+$/g, "")
      .trim();

  // Dedicated Indian plant-coded inkjet batch detector
  let plantBatchValue: string | null = null;
  const plantBatchRegexes = [
    /\b(\d+(?:\.\d+)?\s*\/\s*N[1-9]\s+[0-9A-Z]{4,12}[◊#\*]?)/i,
    /\b(\d+(?:\.\d+)?\s*\/\s*N[1-9][^\n]{0,16})/i,
    /\b(N[1-9]\s+\d{6,8}[◊#\*]?)(?!\d)/i,
  ];
  for (const rx of plantBatchRegexes) {
    const m = batchSearchText.match(rx);
    if (m?.[1]) {
      const cleaned = cleanBatchCandidate(m[1]);
      if (isValidBatchCode(cleaned)) {
        plantBatchValue = cleaned;
        break;
      }
    }
  }

  // Explicit label detector (same-line OR following spatial lines, e.g. "PKD & B. NO.\n27/09/26\n24/01/27\n2.9/N3 270926◊")
  let labeledBatchValue: string | null = null;
  const batchLines = batchSearchText.split("\n").map((l) => l.trim());
  const batchLabelRx =
    /(?:PKD\s*&\s*B[.,]?\s*No\.?|Batch\s*(?:No\.?|Code)?|Lot\s*(?:No\.?|Code)?|B[.,]?\s*No\.?|L[.,]?\s*No\.?|\bBN\b)[.:;\s]*(.*)$/i;

  for (let idx = 0; idx < batchLines.length; idx++) {
    const line = batchLines[idx];
    const lm = line.match(batchLabelRx);
    if (!lm) continue;

    // 1. Check remainder of same line
    const sameLineRest = lm[1]
      .replace(/\b(?:PKD|MFD|MFG|USE\s*BY|EXP(?:IRY)?|BEST\s*BEFORE|MRP|USP|RS)\b.*$/i, "")
      .trim();
    if (sameLineRest) {
      const tokenMatch = sameLineRest.match(
        /^([A-Z0-9/.\-◊#*]+(?:[ \t]+[A-Z0-9/.\-◊#*]{2,}){0,2})/i
      );
      const cand = cleanBatchCandidate(tokenMatch?.[1] || sameLineRest);
      if (isValidBatchCode(cand)) {
        labeledBatchValue = cand;
        break;
      }
    }

    // 2. Scan up to 3 subsequent adjacent lines (skipping calendar dates / tax lines)
    for (let look = 1; look <= 3 && idx + look < batchLines.length; look++) {
      const nextLine = batchLines[idx + look];
      if (!nextLine) continue;
      if (/^(?:MRP|USP|FSSAI|LIC\.?\s*NO|INGRED|NUTRITION|MFG|MARKETED|CALL\s*US)/i.test(nextLine)) {
        break;
      }
      if (/^\(?\s*INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i.test(nextLine)) continue;
      if (parseComparableDateMs(nextLine) !== null) continue;

      const cand = cleanBatchCandidate(nextLine);
      if (isValidBatchCode(cand)) {
        labeledBatchValue = cand;
        break;
      }
    }
    if (labeledBatchValue) break;
  }

  const batchValue =
    (plantBatchValue && (!labeledBatchValue || !/\bN[1-9]\b/i.test(labeledBatchValue))
      ? plantBatchValue
      : labeledBatchValue || plantBatchValue) || null;

  if (batchValue && isValidBatchCode(batchValue)) {
    addField("batch_number", batchValue, null, "declaration");
  }

  // --- Populate Plant Unit License (`unit_fssai_license_n3`) matched via batch plant code or N3 ---
  const batchPlantMatch = batchValue?.match(/(?:^|[^A-Za-z])(N[1-9])(?![A-Za-z])/i);
  const targetPlantCode = batchPlantMatch?.[1]?.toUpperCase() || null;
  const plantLicenses = fssaiCandidates.filter((c) => c.isPlant);
  const matchedUnitLicense =
    (targetPlantCode
      ? plantLicenses.find((c) => c.plantCode === targetPlantCode)
      : undefined) || plantLicenses.find((c) => c.plantCode === "N3");

  if (matchedUnitLicense) {
    addField("unit_fssai_license_n3", matchedUnitLicense.digits, null, matchedUnitLicense.panel);
  }

  // --- Ingredients ---
  const ingSource = sections.ingredientsText || text;
  const ingMatch =
    ingSource.match(
      /\b(?:INGRED[A-Z]*|JGREDIENTS?)\b[:\s]+([\s\S]{10,800}?)(?=\n\s*(?:Nutritio|Sutrtion|Allergen|Llergen|En\s+Advice|Contains|FSSAI|MRP|Best|Mfg|For\s+feedback|$))/i
    ) ||
    text.match(
      /\b(?:INGRED[A-Z]*|JGREDIENTS?)\b[:\s]+([\s\S]{10,800}?)(?=\n\s*(?:Nutritio|Sutrtion|Allergen|Llergen|En\s+Advice|Contains|FSSAI|MRP|Best|Mfg|For\s+feedback|$))/i
    ) ||
    text.match(
      /(?:^|\n)\s*(?:ENTS?[:\s]+)?((?:Potat[oc]|Wheat|Sugar|Milk|Salt|Water|Rice|Corn|Edible|Refined|Cocoa|Oats|Maida)\s*\(\d+%\)[\s\S]{10,700}?)(?=\n\s*(?:Nutritio|Sutrtion|Allergen|Llergen|En\s+Advice|Contains|FSSAI|MRP|$))/i
    );
  if (ingMatch) {
    addField("ingredients", ingMatch[1].replace(/\n/g, " ").replace(/\s+/g, " ").trim(), null, "ingredients");
  }

  // --- Allergens ---
  const allergenMatch = text.match(
    /(?:(?:A?LLERGEN|EN)\s*(?:ADVICE|INFO(?:RMATION)?|WARNING|DECLARATION)[:\s]*([^\n]{4,200})|(Contains\s+(?:Soy|Milk|Wheat|Peanuts?|Tree\s*Nuts|Gluten|Eggs?|Fish|Mustard)[^\n]{0,120}))/i
  );
  const allergenVal = (allergenMatch?.[1] || allergenMatch?.[2])?.trim();
  if (allergenVal) {
    addField("allergens", allergenVal, null, "ingredients");
  }

  // --- Nutrition Facts (row-reconstructed source) ---
  const nutSource = sections.nutritionText || text;

  const energyKcalMatch =
    nutSource.match(/(?:Energy|Calories?)[^\n]{0,40}?(\d+(?:\.\d+)?)\s*(?:kcal|keal|cal)\b/i) ||
    text.match(/(?:Energy|Calories?)[^\n]{0,40}?(\d+(?:\.\d+)?)\s*(?:kcal|keal|cal)\b/i) ||
    nutSource.match(/(?:Energy|Calories?)[:|\s]+(\d+(?:\.\d+)?)(?!\s*k?j\b)/i);
  if (energyKcalMatch) {
    addField("energy_kcal", energyKcalMatch[1], "kcal", "nutrition");
  }

  const totalSugarMatch =
    nutSource.match(/Total\s*Sugar[s]?[:|\s]*(\d+(?:\.\d+)?)\s*g?/i) ||
    text.match(/Total\s*Sugar[s]?[:|\s]*(\d+(?:\.\d+)?)\s*g?/i) ||
    nutSource.match(/(?:^|\n)\s*(?!Added\s+)Sugar[s]?[:|\s]*(\d+(?:\.\d+)?)\s*g?/i);
  if (totalSugarMatch) {
    addField("total_sugar_g", totalSugarMatch[1], "g", "nutrition");
  }

  const nutritionPatterns: [string, RegExp, string][] = [
    ["total_fat_g", /(?:Total\s*Fat)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["saturated_fat_g", /(?:Saturated\s*Fat(?:ty\s*Acids?)?)[^0-9\n]{0,10}(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["trans_fat_g", /(?:Trans\s*Fat(?:ty\s*Acids?)?)[^0-9\n]{0,10}(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["carbohydrates_g", /(?:(?:Total\s*)?Carbohydrate[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["added_sugar_g", /(?:Added\s*Sugar[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["protein_g", /(?:Protein[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["sodium_mg", /(?:Sodium)[:|\s]*(\d+(?:\.\d+)?)\s*(?:mg)?/i, "mg"],
    ["dietary_fiber_g", /(?:(?:Dietary\s*)?Fib(?:re|er))[s]?[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
    ["cholesterol_mg", /(?:Cholesterol)[:|\s]*(\d+(?:\.\d+)?)\s*(?:mg)?/i, "mg"],
  ];

  for (const [key, pattern, unit] of nutritionPatterns) {
    const m = nutSource.match(pattern) || text.match(pattern);
    if (m) {
      addField(key, m[1], unit, "nutrition");
    }
  }

  // --- Veg/Non-veg heuristic ---
  const vegMatch = text.match(/\b(vegetarian|non[\s-]*vegetarian|veg|non[\s-]*veg)\b/i);
  const vegStatus: "veg" | "non_veg" | "uncertain" = vegMatch
    ? vegMatch[1].toLowerCase().includes("non")
      ? "non_veg"
      : "veg"
    : "uncertain";

  return { fields, reviewFlags, brand: detectedBrand, vegStatus };
}

/**
 * Helper to create a PanelSpatialRecord cleanly from per-panel lines and dimensions.
 */
export function buildPanelSpatialRecord(
  panel: string,
  width: number,
  height: number,
  lines: Array<{ text: string; confidence: number; bbox: SpatialBBox; isRotatedStrip?: boolean }>
): PanelSpatialRecord {
  const dbPanel = normalizePanelForDb(panel);
  const normalizedLines: SpatialOcrLine[] = lines.map((l) => ({
    ...l,
    panel,
    dbPanel,
  }));
  const rows = clusterLinesIntoTableRows(normalizedLines);
  const rawText = rows.map((r) => r.rowText).join("\n");
  return {
    panel,
    dbPanel,
    width: Math.max(1, width),
    height: Math.max(1, height),
    lines: normalizedLines,
    rawText,
  };
}
