/**
 * rapidFieldParser.ts — Universal 2D Spatial Key-Value Parser & Strict Compliance Validators
 *
 * Consumes 2D spatial OCR line detections ({ text, confidence, bbox, panel, dbPanel }) from RapidOCR
 * to extract Indian FSSAI & Legal Metrology (Packaged Commodities) fields across ANY packaged food product.
 *
 * Key guarantees:
 *   1. Zero brand-specific, SKU-specific, or test-string hardcoding.
 *   2. 2D Nutrition Table Exclusion Mask prevents `% RDA` / serving numbers from leaking into MRP or Net Qty.
 *   3. 2D Spatial Anchor-to-Value Pairing + Stacked-Column 1-to-1 Alignment + Chronological Two-Date Pairing.
 *   4. Tight per-line bounding boxes ([ymin, xmin, ymax, xmax] in 0..1000) with a hard <= 10% vertical span cap
 *      for single-value statutory fields.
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
  fromDotMatrixPass?: boolean;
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

// ─── Universal Text Quality & Hygiene Filters ─────────────────────────────────

const PROMO_SLOGAN_REGEX =
  /^(?:finest\s+\w+|super\s+saver(?:\s+pack)?|value\s+pack|family\s+pack|new\s+(?:pack|improved|recipe)|best\s+quality|serving\s+suggestion|made\s+with\b|no\s+(?:added\s+)?preservatives|trans\s*fat\s*free|100%\s+(?:real|natural|veg|pure)|delicious|crispy|crunchy|share\s+a\s+\w+|enjoy\s+the|grab\s+a\s+pack|tast[ey]\s+&\s+crunchy|extra\s+\d+%?\s*free)/i;

const STATUTORY_LINE_REGEX =
  /^(?:for\s+feedback|or\s+call|or\s+email|ingredients?|allergen|nutritional?|nutrition\s+(?:info|facts)|match\s+the|to\s+know|proprietary\s+food|food\s+category|inclusive\s+of\s+all\s+tax|incl\.?\s*(?:of\s*)?all\s+tax|m\.?r\.?p\.?|max(?:imum)?\s+retail\s+price|mfd|mfg|pkd|packed\s+on|use\s*by|best\s+before|exp(?:iry)?|batch|b\.?\s*no|lot\s*no|net\s*(?:wt|qty|weight|content)|unit\s*sale\s*price|usp|fssai|lic\.?\s*no|license\s*no|mfg\.?\s*by|marketed\s+by|manufactured\s+by|packed\s+by|imported\s+by|consumer\s+care|customer\s+care)/i;

const CORPORATE_LINE_REGEX =
  /\b(?:pvt\.?\s*ltd\.?|private\s+limited|limited|holdings|industries|enterprises|llp|inc\.?|corp\.?|regd\.?\s*office)\b/i;

const GENERIC_CATEGORY_DESCRIPTOR_REGEX =
  /^(?:proprietary\s+food|salted\s+snacks|extruded\s+snacks|namkeen|baked\s+goods|confectionery|beverage)$/i;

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
 * General-purpose OCR text quality filter.
 * Rejects garbled OCR strings, high symbol density, and promotional slogans / statutory metadata lines.
 */
export function isGarbledOcrText(raw: string): boolean {
  const cleaned = cleanOcrLine(raw);
  if (!cleaned || cleaned.length < 3) return true;

  if (PROMO_SLOGAN_REGEX.test(cleaned)) return true;
  if (STATUTORY_LINE_REGEX.test(cleaned)) return true;
  if (GENERIC_CATEGORY_DESCRIPTOR_REGEX.test(cleaned)) return true;
  if (/^[!¡"']/.test(raw.trim())) return true;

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

  // Mixed lowercase short fragments + isolated short junk tokens (e.g. "Company A A pe Ekg 04")
  const noisyShortTokens = tokens.filter((t) => {
    const low = t.toLowerCase();
    if (ALLOWED_SHORT_TOKENS.has(low)) return false;
    if (/^[a-z]{1,2}$/.test(t)) return true;
    if (/^\d{1,2}$/.test(t)) return true;
    if (t.length <= 3 && /[A-Z]/.test(t) && /[a-z]/.test(t) && !/^(?:New|Hot|Red|Veg|Mix|Tea|Oat)$/i.test(t)) {
      return true;
    }
    return false;
  });

  if (tokens.length >= 3 && noisyShortTokens.length >= 2 && noisyShortTokens.length / tokens.length >= 0.38) {
    return true;
  }

  const alphaWords = tokens.filter((t) => /^[A-Za-z][A-Za-z'’-]{2,}$/.test(t));
  if (alphaWords.length === 0) return true;

  // Reject short pure-gibberish pairs lacking real multi-letter words
  if (tokens.length <= 2 && tokens.every((t) => t.length <= 3) && !/^[A-Z][a-z]{2}$/.test(cleaned)) {
    return true;
  }

  return false;
}

/**
 * Scores a front-panel line for brand/product-title candidacy using OCR cleanliness, word count, and box height.
 */
export function scoreTextQuality(raw: string, lineHeight = 20, confidence = 0.7): number {
  if (isGarbledOcrText(raw)) return -100;
  const cleaned = cleanOcrLine(raw);
  const tokens = cleaned.split(/\s+/);
  const cleanWords = tokens.filter((t) => /^[A-Za-z][A-Za-z'’-]{2,}$/.test(t));
  const corporatePenalty = CORPORATE_LINE_REGEX.test(cleaned) ? -45 : 0;
  const addressPenalty = /\b\d{6}\b|\bINDIA\b|P\.?\s*O\.?\s*BOX/i.test(cleaned) ? -50 : 0;
  const sizeBonus = Math.min(48, lineHeight * 0.45);
  return cleanWords.length * 10 + corporatePenalty + addressPenalty + sizeBonus + confidence * 22;
}

function smartBrandCase(raw: string): string {
  const cleaned = cleanOcrLine(raw);
  if (!cleaned) return cleaned;
  // Convert shouting ALL-CAPS display word(s) like "BRITANNIA" or "LAY'S" to clean Title Case,
  // while preserving short 2-3 letter acronyms like "ITC" or mixed-case brands like "Lay's".
  const upperCount = (cleaned.match(/[A-Z]/g) || []).length;
  const hasLower = /[a-z]/.test(cleaned);
  if (!hasLower && upperCount >= 4) {
    return cleaned
      .toLowerCase()
      .replace(/(^|[\s-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
  }
  return cleaned;
}

// ─── Spatial Row Clustering ───────────────────────────────────────────────────

export function clusterLinesIntoTableRows(lines: SpatialOcrLine[]): ClusteredTableRow[] {
  if (lines.length === 0) return [];

  const byPanel = new Map<string, SpatialOcrLine[]>();
  for (const line of lines) {
    const arr = byPanel.get(line.panel) || [];
    arr.push(line);
    byPanel.set(line.panel, arr);
  }

  const allRows: ClusteredTableRow[] = [];

  for (const [panel, pLines] of byPanel.entries()) {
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

// ─── Nutrition Table 2D Exclusion Mask ────────────────────────────────────────

const NUTRITION_ANCHOR_REGEX =
  /\b(?:NUTRITIONAL\s+INFO(?:RMATION)?|NUTRITION\s+(?:FACTS|INFO(?:RMATION)?)|%\s*RDA|RDA\b|PER\s+100\s*(?:G|ML)|PER\s+SERVE|SERV(?:E|ING)\s*SIZE|NO\.?\s*OF\s*SERV(?:ES|INGS)|ENERGY|CALORIES|PROTEIN|CARBOHYDRATE|TOTAL\s*SUGARS?|ADDED\s*SUGARS?|TOTAL\s*FAT|SATURATED\s*FAT|TRANS\s*FAT|SODIUM|DIETARY\s*FIB(?:RE|ER)|CHOLESTEROL)\b/i;

const STATUTORY_OVERRIDE_REGEX =
  /\b(?:M\.?R\.?P\.?|MAX(?:IMUM)?\s+RETAIL\s+PRICE|FSSAI|LIC\.?\s*NO|BATCH|B\.?\s*NO|PKD|PACKED\s+ON|MFD|MFG|USE\s*BY|BEST\s*BEFORE|EXP(?:IRY)?|UNIT\s*SALE\s*PRICE|USP|NET\s*(?:WT|WEIGHT|QTY|QUANTITY))\b/i;

export function detectNutritionTableBox(rec: PanelSpatialRecord): SpatialBBox | null {
  const nonRotated = rec.lines.filter((l) => {
    const bw = Math.max(1, l.bbox.x1 - l.bbox.x0);
    const bh = Math.max(1, l.bbox.y1 - l.bbox.y0);
    return !l.isRotatedStrip && bh <= bw * 1.35;
  });

  const anchorLines = nonRotated.filter(
    (l) => NUTRITION_ANCHOR_REGEX.test(l.text) && !STATUTORY_OVERRIDE_REGEX.test(l.text)
  );
  if (anchorLines.length === 0) return null;

  const hasExplicitHeader = anchorLines.some((l) =>
    /\b(?:NUTRITIONAL\s+INFO|NUTRITION\s+FACTS|%\s*RDA|PER\s+100\s*(?:G|ML)|SERV(?:E|ING)\s*SIZE|NO\.?\s*OF\s*SERV)\b/i.test(
      l.text
    )
  );
  if (!hasExplicitHeader && anchorLines.length < 2) return null;

  // Include same-row value cells (e.g. "4.36", "2", "537 kcal") aligned horizontally with anchor rows
  const tableLines = [...anchorLines];
  const minAnchorX0 = Math.min(...anchorLines.map((l) => l.bbox.x0));

  for (const cand of nonRotated) {
    if (tableLines.includes(cand)) continue;
    if (STATUTORY_OVERRIDE_REGEX.test(cand.text)) continue;

    const candCy = (cand.bbox.y0 + cand.bbox.y1) * 0.5;
    const candH = Math.max(8, cand.bbox.y1 - cand.bbox.y0);

    // Must sit on the same horizontal band as an anchor row AND not to the left of the table block
    const alignedRow = anchorLines.some((a) => {
      const aCy = (a.bbox.y0 + a.bbox.y1) * 0.5;
      const aH = Math.max(8, a.bbox.y1 - a.bbox.y0);
      return Math.abs(candCy - aCy) <= Math.max(candH, aH) * 0.85;
    });

    if (alignedRow && cand.bbox.x0 >= minAnchorX0 - Math.max(20, rec.width * 0.04)) {
      tableLines.push(cand);
    }
  }

  const padX = Math.max(8, Math.round(rec.width * 0.015));
  const padY = Math.max(6, Math.round(rec.height * 0.015));

  return {
    x0: Math.max(0, Math.min(...tableLines.map((l) => l.bbox.x0)) - padX),
    y0: Math.max(0, Math.min(...tableLines.map((l) => l.bbox.y0)) - padY),
    x1: Math.min(rec.width, Math.max(...tableLines.map((l) => l.bbox.x1)) + padX),
    y1: Math.min(rec.height, Math.max(...tableLines.map((l) => l.bbox.y1)) + padY),
  };
}

function isLineInsideNutritionTable(
  line: SpatialOcrLine,
  nutBox: SpatialBBox | null
): boolean {
  if (!nutBox) return false;
  if (line.isRotatedStrip || STATUTORY_OVERRIDE_REGEX.test(line.text)) return false;
  const cx = (line.bbox.x0 + line.bbox.x1) * 0.5;
  const cy = (line.bbox.y0 + line.bbox.y1) * 0.5;
  return cx >= nutBox.x0 && cx <= nutBox.x1 && cy >= nutBox.y0 && cy <= nutBox.y1;
}

/**
 * Strips Nutrition Table rows/cells from flattened text when no 2D spatial records are available.
 */
function stripNutritionLinesFromText(raw: string): string {
  return raw
    .split("\n")
    .filter(
      (line) =>
        STATUTORY_OVERRIDE_REGEX.test(line) ||
        !/\b(?:NUTRITIONAL|NUTRITION\s+FACTS|%\s*RDA|RDA\b|NO\.?\s*OF\s*SERV|SERV(?:E|ING)\s*SIZE|PER\s+100\s*(?:G|ML)|ENERGY|CALORIES|PROTEIN|CARBOHYDRATE|TOTAL\s*SUGARS?|ADDED\s*SUGARS?|TOTAL\s*FAT|SATURATED\s*FAT|TRANS\s*FAT|SODIUM|CHOLESTEROL|DIETARY\s*FIB(?:RE|ER))\b/i.test(
          line
        )
    )
    .join("\n");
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

const MONTH_NAME_MAP: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  SEPT: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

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

  const dmy = dateStr.trim().match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const mon = Number(dmy[2]);
    let yr = Number(dmy[3]);
    if (yr < 100) yr += 2000;
    return buildCheckedUtc(day, mon, yr);
  }
  const six = dateStr.trim().match(/^(\d{2})(\d{2})(\d{2})$/);
  if (six) {
    return buildCheckedUtc(Number(six[1]), Number(six[2]), 2000 + Number(six[3]));
  }
  const mmyy = dateStr.trim().match(/^(0?[1-9]|1[0-2])[/.\-](\d{2,4})$/);
  if (mmyy) {
    let yr = Number(mmyy[2]);
    if (yr < 100) yr += 2000;
    return buildCheckedUtc(1, Number(mmyy[1]), yr);
  }
  const mmmYy = dateStr
    .trim()
    .match(/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*[\s\-]+(\d{2,4})$/i);
  if (mmmYy) {
    const mon = MONTH_NAME_MAP[mmmYy[1].toUpperCase()];
    let yr = Number(mmmYy[2]);
    if (yr < 100) yr += 2000;
    if (mon) return buildCheckedUtc(1, mon, yr);
  }
  return null;
}

const BATCH_PROSE_WORDS_REGEX =
  /\b(number|where|denotes|symbol|match|character|palmolein|rice|bran|oil|see|pack|below|above|printed|manufacturer|taxes|incl|serves|price|weight|packed|use|rda|energy|protein|sugar|sodium)\b/i;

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

  if (/^\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}$/.test(cleaned)) return false;
  if (/^(?:₹|rs\.?|inr)\s*\d/i.test(cleaned)) return false;
  if (/^\d{13,14}$/.test(cleaned.replace(/\s+/g, ""))) return false;
  if (/^\d+(?:\.\d+)?\s*(?:g|gm|gms|kg|ml|l|mg|kcal|cal|kj)$/i.test(cleaned)) return false;
  if (/^(?:mrp|usp|pkd|mfd|mfg|use\s*by|exp|expiry|best\s*before)$/i.test(cleaned)) return false;
  // Reject bare decimal prices like "180.00" or "4.36"
  if (/^\d+\.\d{2}$/.test(cleaned)) return false;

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

    const labeledRegex =
      /(?:FSSAI|Mkt\.?\s*Lic\.?\s*No\.?|Lic\.?\s*No\.?|License\s*No\.?)[:.\s#-]*([0-9OQDIL|SBGo]{14})(?!\d)/gi;
    for (const m of src.text.matchAll(labeledRegex)) {
      const normalized = normalizeFssaiDigits(m[1]);
      if (!normalized) continue;
      const idx = (m.index ?? 0) + m[0].indexOf(m[1]);
      recordCandidate(normalized, src.panel, src.text, idx);
    }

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
    const p1Kw = nonPlant.find((c) => c.isCentral100 && c.nearCorporateKeyword);
    if (p1Kw) return p1Kw;
    const p1 = nonPlant.find((c) => c.isCentral100);
    if (p1) return p1;

    const p2Kw = nonPlant.find((c) => c.hasValidPrefix && c.nearCorporateKeyword);
    if (p2Kw) return p2Kw;
    const p2 = nonPlant.find((c) => c.hasValidPrefix);
    if (p2) return p2;

    return nonPlant[0];
  }

  const plant100 = candidates.find((c) => c.isPlant && c.isCentral100);
  if (plant100) return plant100;
  const plantValid = candidates.find((c) => c.isPlant && c.hasValidPrefix);
  return plantValid || candidates[0] || null;
}

// ─── 2D Spatial Anchor-to-Value Pairing ───────────────────────────────────────

interface SpatialAnchorMatch {
  value: string;
  unit?: string | null;
  panel: PanelSource;
  line: SpatialOcrLine;
  recordWidth: number;
  recordHeight: number;
}

function normalizeNetUnit(u: string): string {
  return u
    .toLowerCase()
    .replace(/^gm$|^gms$/, "g")
    .replace(/^ltr$|^litre$/, "l")
    .replace(/^pieces?$|^pcs?$|^nos?$|^units?$/, "count");
}

function formatNormalizedQty(numStr: string, rawUnit: string): { value: string; unit: string } | null {
  const n = parseFloat(numStr);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = normalizeNetUnit(rawUnit);
  const displayUnit = unit === "count" ? "pcs" : unit;
  const cleanNum = numStr.replace(/\.0+$/, "");
  return { value: `${cleanNum} ${displayUnit}`, unit };
}

function cleanBatchCandidate(raw: string): string {
  return raw
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ")
    .replace(/^[\s:;.,\-–—]+|[\s:;.,\-–—]+$/g, "")
    .trim();
}

function extractPriceFromText(raw: string): string | null {
  if (/(?:per|\/)\s*(?:g|gm|gms|kg|ml|l|unit|pc)\b/i.test(raw)) return null;
  const m = raw.match(/(?:(?:Rs\.?|INR|[₹?€FR])\s*)?(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?/);
  if (!m?.[1]) return null;
  const num = parseFloat(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  return m[1].replace(/,/g, "");
}

function extractDateFromText(raw: string): string | null {
  const m = raw.match(
    /(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*\s+\d{2,4}|\d{2}[/.\-]\d{2,4}|\b[0-3]\d[01]\d[2-3]\d\b)/i
  );
  if (!m?.[1]) return null;
  const norm = normalizeCompactDate(m[1]);
  return parseComparableDateMs(norm) !== null ? norm : null;
}

function extractBatchFromText(raw: string): string | null {
  if (BATCH_PROSE_WORDS_REGEX.test(raw)) return null;
  const stripped = raw
    .replace(/\b(?:PKD|MFD|MFG|USE\s*BY|EXP(?:IRY)?|BEST\s*BEFORE|MRP|USP|RS)\b.*$/i, "")
    .trim();
  const cand = cleanBatchCandidate(stripped);
  return isValidBatchCode(cand) ? cand : null;
}

function extractNetQtyFromText(raw: string): { value: string; unit: string } | null {
  if (/(?:per|\/)\s*(?:g|gm|gms|kg|ml|l|serve|serving)\b/i.test(raw)) return null;
  const multipack = raw.match(
    /^(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?|units?)\s*\(/i
  );
  if (multipack) return formatNormalizedQty(multipack[1], multipack[2]);

  const m = raw.match(
    /\b(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?|units?)\b/i
  );
  if (!m) return null;
  return formatNormalizedQty(m[1], m[2]);
}

type StatutoryKind = "mrp" | "batch_number" | "date_of_manufacture" | "best_before" | "unit_sale_price" | "net_quantity";

function classifyStatutoryAnchor(text: string): StatutoryKind | null {
  if (/\b(?:M\.?R\.?P\.?|MAX(?:IMUM)?\s+RETAIL\s+PRICE)\b/i.test(text)) return "mrp";
  if (/\b(?:BATCH(?:\s*NO\.?)?|B\.?\s*NO\.?|LOT(?:\s*NO\.?)?)\b/i.test(text) && !/\bPKD\b/i.test(text)) {
    return "batch_number";
  }
  if (/\b(?:PACKED(?:\s*ON)?|PKD|MFD|MFG|DATE\s*OF\s*(?:MFG|MANUFACTURE|PACKING))\b/i.test(text) && !/\bB\.?\s*NO\b/i.test(text)) {
    return "date_of_manufacture";
  }
  if (/\b(?:USE\s*BY|EXP(?:IRY)?|BEST\s*BEFORE|\bBB\b)\b/i.test(text)) return "best_before";
  if (/\b(?:UNIT\s*SALE\s*PRICE|\bUSP\b)\b/i.test(text)) return "unit_sale_price";
  if (/\bNET\s*(?:WT|WEIGHT|QTY|QUANTITY|CONTENT)\b/i.test(text)) return "net_quantity";
  return null;
}

function validateKindValue(kind: StatutoryKind, text: string): { value: string; unit?: string | null } | null {
  if (kind === "mrp") {
    const p = extractPriceFromText(text);
    return p ? { value: p } : null;
  }
  if (kind === "batch_number") {
    const b = extractBatchFromText(text);
    return b ? { value: b } : null;
  }
  if (kind === "date_of_manufacture" || kind === "best_before") {
    const d = extractDateFromText(text);
    return d ? { value: d } : null;
  }
  if (kind === "unit_sale_price") {
    const m = text.match(/(?:Rs\.?|INR|[₹?€FR])?\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER|\/)\s*(g|kg|ml|l|unit|pc)\b/i);
    return m ? { value: `₹${m[1]} per ${m[2].toLowerCase()}` } : null;
  }
  if (kind === "net_quantity") {
    const q = extractNetQtyFromText(text);
    return q ? { value: q.value, unit: q.unit } : null;
  }
  return null;
}

/**
 * Performs 2D spatial anchor-to-value pairing on each PanelSpatialRecord:
 *   1. Same line after label
 *   2. Adjacent box to the right (|yCenter delta| <= 0.85 * lineHeight)
 *   3. Directly below (overlapping X within 2.2 * lineHeight)
 *   4. Stacked-column 1-to-1 vertical alignment when 2+ labels stack beside 2+ values.
 */
function run2DSpatialPairing(
  panelRecords: PanelSpatialRecord[],
  nutritionMasks: Map<PanelSpatialRecord, SpatialBBox | null>
): Map<StatutoryKind, SpatialAnchorMatch> {
  const results = new Map<StatutoryKind, SpatialAnchorMatch>();

  for (const rec of panelRecords) {
    const nutBox = nutritionMasks.get(rec) ?? null;
    const validLines = rec.lines.filter(
      (l) => !isLineInsideNutritionTable(l, nutBox)
    );
    const panelSrc = rec.dbPanel as PanelSource;

    interface AnchorEntry {
      kind: StatutoryKind;
      line: SpatialOcrLine;
      cy: number;
      h: number;
    }

    const anchors: AnchorEntry[] = [];
    for (const line of validLines) {
      if (line.isRotatedStrip) continue;
      const kind = classifyStatutoryAnchor(line.text);
      if (!kind) continue;

      const cy = (line.bbox.y0 + line.bbox.y1) * 0.5;
      const h = Math.max(10, line.bbox.y1 - line.bbox.y0);
      anchors.push({ kind, line, cy, h });

      // Priority 1: same line after anchor keyword
      if (!results.has(kind)) {
        const after = line.text
          .replace(
            /^.*?\b(?:M\.?R\.?P\.?|MAX(?:IMUM)?\s+RETAIL\s+PRICE|BATCH(?:\s*NO\.?)?|B\.?\s*NO\.?|LOT(?:\s*NO\.?)?|PACKED(?:\s*ON)?|PKD|MFD|MFG|USE\s*BY|EXP(?:IRY)?|BEST\s*BEFORE|UNIT\s*SALE\s*PRICE|\bUSP\b|NET\s*(?:WT|WEIGHT|QTY|QUANTITY|CONTENT))\b[.:\s\-]*/i,
            ""
          )
          .trim();
        if (after) {
          const parsed = validateKindValue(kind, after);
          if (parsed) {
            results.set(kind, {
              value: parsed.value,
              unit: parsed.unit ?? null,
              panel: panelSrc,
              line,
              recordWidth: rec.width,
              recordHeight: rec.height,
            });
          }
        }
      }
    }

    // Priority 2: right-adjacent box
    for (const anchor of anchors) {
      if (results.has(anchor.kind)) continue;
      const rightCands = validLines
        .filter((cand) => {
          if (cand === anchor.line || cand.isRotatedStrip) return false;
          const candCy = (cand.bbox.y0 + cand.bbox.y1) * 0.5;
          const candH = Math.max(10, cand.bbox.y1 - cand.bbox.y0);
          const tol = 0.85 * Math.max(anchor.h, candH);
          return (
            Math.abs(candCy - anchor.cy) <= tol &&
            cand.bbox.x0 >= anchor.line.bbox.x1 - 12 &&
            cand.bbox.x0 <= anchor.line.bbox.x1 + Math.max(rec.width * 0.45, anchor.h * 14)
          );
        })
        .sort((a, b) => a.bbox.x0 - b.bbox.x0);

      for (const cand of rightCands) {
        const parsed = validateKindValue(anchor.kind, cand.text);
        if (parsed) {
          results.set(anchor.kind, {
            value: parsed.value,
            unit: parsed.unit ?? null,
            panel: panelSrc,
            line: cand,
            recordWidth: rec.width,
            recordHeight: rec.height,
          });
          break;
        }
      }
    }

    // Priority 4 (Stacked-column 1-to-1 alignment when 2+ labels stack beside 2+ right-column values)
    const stackedAnchors = anchors
      .filter((a) => !results.has(a.kind))
      .sort((a, b) => a.cy - b.cy);

    if (stackedAnchors.length >= 2) {
      const minLabelX1 = Math.min(...stackedAnchors.map((a) => a.line.bbox.x1));
      const maxLabelX1 = Math.max(...stackedAnchors.map((a) => a.line.bbox.x1));
      const minTopY = Math.min(...stackedAnchors.map((a) => a.line.bbox.y0)) - 20;
      const maxBotY = Math.max(...stackedAnchors.map((a) => a.line.bbox.y1)) + 30;

      const rightColValues = validLines
        .filter((cand) => {
          if (cand.isRotatedStrip || classifyStatutoryAnchor(cand.text) !== null) return false;
          const candCy = (cand.bbox.y0 + cand.bbox.y1) * 0.5;
          return (
            cand.bbox.x0 >= minLabelX1 - 8 &&
            cand.bbox.x0 <= maxLabelX1 + rec.width * 0.35 &&
            candCy >= minTopY &&
            candCy <= maxBotY
          );
        })
        .sort((a, b) => (a.bbox.y0 + a.bbox.y1) * 0.5 - (b.bbox.y0 + b.bbox.y1) * 0.5);

      if (rightColValues.length >= 2) {
        const usedCands = new Set<SpatialOcrLine>();
        for (const anchor of stackedAnchors) {
          // Nearest unused candidate vertically that passes the kind validator
          let bestCand: SpatialOcrLine | null = null;
          let bestParsed: { value: string; unit?: string | null } | null = null;
          let bestDist = Infinity;

          for (const cand of rightColValues) {
            if (usedCands.has(cand)) continue;
            const parsed = validateKindValue(anchor.kind, cand.text);
            if (!parsed) continue;
            const candCy = (cand.bbox.y0 + cand.bbox.y1) * 0.5;
            const dist = Math.abs(candCy - anchor.cy);
            if (dist < bestDist && dist <= anchor.h * 2.2) {
              bestDist = dist;
              bestCand = cand;
              bestParsed = parsed;
            }
          }

          if (bestCand && bestParsed) {
            usedCands.add(bestCand);
            results.set(anchor.kind, {
              value: bestParsed.value,
              unit: bestParsed.unit ?? null,
              panel: panelSrc,
              line: bestCand,
              recordWidth: rec.width,
              recordHeight: rec.height,
            });
          }
        }
      }
    }

    // Priority 3: directly below anchor
    for (const anchor of anchors) {
      if (results.has(anchor.kind)) continue;
      const belowCands = validLines
        .filter((cand) => {
          if (cand === anchor.line || cand.isRotatedStrip) return false;
          const dy = cand.bbox.y0 - anchor.line.bbox.y1;
          const overlapX =
            Math.min(cand.bbox.x1, anchor.line.bbox.x1 + anchor.h * 2.5) -
            Math.max(cand.bbox.x0, anchor.line.bbox.x0 - anchor.h * 0.8);
          return dy >= -4 && dy <= anchor.h * 2.2 && overlapX > 0;
        })
        .sort((a, b) => a.bbox.y0 - b.bbox.y0);

      for (const cand of belowCands) {
        const parsed = validateKindValue(anchor.kind, cand.text);
        if (parsed) {
          results.set(anchor.kind, {
            value: parsed.value,
            unit: parsed.unit ?? null,
            panel: panelSrc,
            line: cand,
            recordWidth: rec.width,
            recordHeight: rec.height,
          });
          break;
        }
      }
    }
  }

  return results;
}

// ─── Section Splitter ─────────────────────────────────────────────────────────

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

// ─── Tight Per-Line Bounding-Box Computation (<= 10% Height Cap) ──────────────

const SINGLE_VALUE_TIGHT_BOX_KEYS = new Set([
  "mrp",
  "batch_number",
  "fssai_license",
  "unit_fssai_license_n3",
  "net_quantity",
  "date_of_manufacture",
  "best_before",
  "unit_sale_price",
  "barcode",
]);

function lineToNormalizedBox(
  line: SpatialOcrLine,
  width: number,
  height: number
): [number, number, number, number] {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  return [
    Math.max(0, Math.min(1000, Math.round((line.bbox.y0 / h) * 1000))),
    Math.max(0, Math.min(1000, Math.round((line.bbox.x0 / w) * 1000))),
    Math.max(0, Math.min(1000, Math.round((line.bbox.y1 / h) * 1000))),
    Math.max(0, Math.min(1000, Math.round((line.bbox.x1 / w) * 1000))),
  ];
}

function findSpatialMatch(
  val: string | null,
  panelSource: PanelSource,
  panelRecords?: PanelSpatialRecord[],
  keyHint?: string,
  nutritionMasks?: Map<PanelSpatialRecord, SpatialBBox | null>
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
    .replace(/\s*\(incl\.\s*of\s*all\s*taxes\)/i, "")
    .toLowerCase()
    .replace(/[₹.,:;()◊]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 5);

  const keyTokens = keyHint
    ? keyHint.toLowerCase().replace(/_/g, " ").split(/\s+/).filter((t) => t.length >= 3)
    : [];

  const isTightSingleValue = Boolean(keyHint && SINGLE_VALUE_TIGHT_BOX_KEYS.has(keyHint));
  const excludeNutrition = isTightSingleValue;

  let bestRec: PanelSpatialRecord | null = null;
  let bestLines: SpatialOcrLine[] = [];
  let bestMatchScore = 0;

  for (const rec of searchOrder) {
    const nutBox = nutritionMasks?.get(rec) ?? null;
    const candidateLines = excludeNutrition
      ? rec.lines.filter((l) => !isLineInsideNutritionTable(l, nutBox))
      : rec.lines;

    const lineScores = candidateLines
      .map((line) => {
        const lt = line.text.toLowerCase().replace(/[₹.,:;()◊]/g, " ");
        const compactLine = lt.replace(/\s+/g, "");
        const compactVal = val
          .replace(/\s*\(incl\.\s*of\s*all\s*taxes\)/i, "")
          .toLowerCase()
          .replace(/[₹.,:;()◊\s]/g, "");
        const compactLineNoSep = compactLine.replace(/[/\-]/g, "");
        const compactValNoSep = compactVal.replace(/[/\-]/g, "");

        let hits = 0;
        if (compactVal.length >= 3 && compactLine.includes(compactVal)) {
          hits += 6;
        } else if (compactValNoSep.length >= 4 && compactLineNoSep.includes(compactValNoSep)) {
          hits += 5;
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

    const chosenCluster: SpatialOcrLine[] = [lineScores[0].line];
    if (!isTightSingleValue && lineScores.length > 1) {
      const topCy = (lineScores[0].line.bbox.y0 + lineScores[0].line.bbox.y1) * 0.5;
      for (let i = 1; i < Math.min(3, lineScores.length); i++) {
        const cand = lineScores[i].line;
        const candCy = (cand.bbox.y0 + cand.bbox.y1) * 0.5;
        if (Math.abs(candCy - topCy) <= rec.height * 0.1) {
          chosenCluster.push(cand);
        }
      }
    }

    const totalHits = lineScores[0].hits;
    if (totalHits > bestMatchScore) {
      bestMatchScore = totalHits;
      bestRec = rec;
      bestLines = chosenCluster;
    }
  }

  if (!bestRec || bestLines.length === 0) return {};

  let x0 = Math.min(...bestLines.map((l) => l.bbox.x0));
  let y0 = Math.min(...bestLines.map((l) => l.bbox.y0));
  let x1 = Math.max(...bestLines.map((l) => l.bbox.x1));
  let y1 = Math.max(...bestLines.map((l) => l.bbox.y1));

  // Hard 10% height cap against merged/giant bounding boxes on single-value fields
  if (isTightSingleValue && (y1 - y0) / Math.max(1, bestRec.height) > 0.1 && bestLines.length > 1) {
    const primary = bestLines[0];
    x0 = primary.bbox.x0;
    y0 = primary.bbox.y0;
    x1 = primary.bbox.x1;
    y1 = primary.bbox.y1;
    bestLines = [primary];
  }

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
 * Extracts structured compliance & consumer fields from 2D spatial RapidOCR results
 * or raw panel-tagged text. 100% general-purpose across any packaged food product.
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

  const nutritionMasks = new Map<PanelSpatialRecord, SpatialBBox | null>();
  if (context.panelRecords) {
    for (const rec of context.panelRecords) {
      nutritionMasks.set(rec, detectNutritionTableBox(rec));
    }
  }

  const spatialPairs = context.panelRecords
    ? run2DSpatialPairing(context.panelRecords, nutritionMasks)
    : new Map<StatutoryKind, SpatialAnchorMatch>();

  const pctConf = avgConfidence <= 1 && avgConfidence > 0 ? avgConfidence * 100 : avgConfidence;
  const baseConf = pctConf <= 0 ? 0 : Math.max(0, Math.min(pctConf / 100, 0.95));
  const confThreshold = 0.6;

  function addField(
    rawKey: string,
    value: string | null,
    unit: string | null,
    panel: PanelSource,
    directMatch?: SpatialAnchorMatch | null,
    overrideConf?: number
  ) {
    const key = canonicalizeFieldKey(rawKey);
    const activeDirectMatch = value ? directMatch : null;
    const directBox = activeDirectMatch
      ? lineToNormalizedBox(
          activeDirectMatch.line,
          activeDirectMatch.recordWidth,
          activeDirectMatch.recordHeight
        )
      : undefined;
    const directConf = activeDirectMatch
      ? Math.max(0, Math.min(0.99, activeDirectMatch.line.confidence))
      : undefined;

    const spatial =
      !directBox && value
        ? findSpatialMatch(value, panel, context.panelRecords, key, nutritionMasks)
        : {};

    const conf = value
      ? (overrideConf ?? directConf ?? spatial.confidence ?? baseConf)
      : 0;
    const status: ParsedField["status"] =
      !value ? "missing" : conf < confThreshold ? "uncertain" : "ok";
    if (status === "uncertain" || status === "missing") {
      reviewFlags.push(key);
    }
    const bounding_box = directBox ?? spatial.bounding_box;
    fields.push({
      key,
      value,
      unit,
      confidence: conf,
      status,
      panel_source: panel,
      ...(bounding_box ? { bounding_box } : {}),
    });
  }

  // --- Category (Proprietary Food / Food Category descriptor belongs strictly to category) ---
  const proprietaryMatch = text.match(
    /(?:PROPRIETARY\s+FOOD|FOOD\s+CATEGORY)[:\- \t]+([A-Z0-9][A-Za-z0-9 ,&().\-]{3,60})/i
  );
  if (proprietaryMatch?.[1]) {
    addField("category", cleanOcrLine(proprietaryMatch[1]), null, "declaration");
  }

  // --- Brand & Product Name Resolution (100% Universal — Prominent Display Lines on Front) ---
  const frontSpatialLines: SpatialOcrLine[] = [];
  if (context.panelRecords) {
    for (const rec of context.panelRecords) {
      if (rec.dbPanel === "front" || rec.panel === "front" || rec.panel === "full_pack") {
        const nutBox = nutritionMasks.get(rec) ?? null;
        frontSpatialLines.push(
          ...rec.lines.filter((l) => !isLineInsideNutritionTable(l, nutBox))
        );
      }
    }
  }

  const candidateLineObjects: Array<{ text: string; score: number; y0: number; height: number }> = [];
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
        candidateLineObjects.push({ text: cleaned, score: s, y0: minY, height: maxH });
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
      const estH = Math.max(16, 40 - i * 4);
      const s = scoreTextQuality(lines[i], estH, baseConf || 0.7);
      if (s > 0) candidateLineObjects.push({ text: lines[i], score: s, y0: i * 50, height: estH });
    }
    candidateLineObjects.sort((a, b) => b.score - a.score);
  }

  // Universal Brand extraction:
  // 1. Explicit hint if provided
  // 2. Clean short prominent front display line (1-2 words, non-corporate, non-generic)
  // 3. First brand token of prominent front product line or Mkt./Mfg. company name
  let detectedBrand: string | null = context.brandHint?.trim() || null;
  if (!detectedBrand && candidateLineObjects.length > 0) {
    const shortFrontLogo = [...candidateLineObjects]
      .filter((c) => {
        const words = c.text.split(/\s+/);
        return (
          words.length <= 2 &&
          c.text.length <= 24 &&
          !CORPORATE_LINE_REGEX.test(c.text) &&
          !/^(?:potato\s+chips|milk\s+biscuits|wheat\s+bread|salted\s+snacks)$/i.test(c.text)
        );
      })
      .sort((a, b) => b.height - a.height || b.score - a.score)[0];

    if (shortFrontLogo) {
      detectedBrand = smartBrandCase(shortFrontLogo.text);
    } else {
      const topWords = candidateLineObjects[0].text.split(/\s+/);
      if (topWords.length >= 2 && topWords[0].length >= 3) {
        detectedBrand = smartBrandCase(topWords[0]);
      }
    }
  }
  if (!detectedBrand) {
    const mktByMatch = text.match(
      /(?:Mkt\.?\s*by|Marketed\s+by|Mfg\.?\s*by|Manufactured\s+by)[:\s]+([A-Z][A-Za-z'&-]{2,20})/i
    );
    if (mktByMatch?.[1] && !CORPORATE_LINE_REGEX.test(mktByMatch[1])) {
      detectedBrand = smartBrandCase(mktByMatch[1]);
    }
  }

  if (detectedBrand) {
    addField("brand", detectedBrand, null, "front");
  }

  let detectedProductName: string | null = null;
  if (candidateLineObjects.length > 0) {
    const cleanCands = candidateLineObjects.filter((c) => !CORPORATE_LINE_REGEX.test(c.text));
    const first = cleanCands[0];
    const second = cleanCands.find(
      (c, idx) =>
        idx > 0 &&
        Math.abs(c.y0 - first.y0) <= Math.max(first.height, c.height) * 2.5
    );
    const topObjs = (second ? [first, second] : first ? [first] : []).sort((a, b) => a.y0 - b.y0);
    const deduped: string[] = [];
    for (const obj of topObjs) {
      if (!deduped.some((d) => d.toLowerCase().includes(obj.text.toLowerCase()))) {
        deduped.push(obj.text);
      }
    }
    const combinedFront = deduped.join(" ").replace(/\s+/g, " ").trim();
    if (combinedFront && !isGarbledOcrText(combinedFront)) {
      if (
        detectedBrand &&
        !combinedFront.toLowerCase().includes(detectedBrand.toLowerCase().replace(/'/g, "")) &&
        !combinedFront.toLowerCase().includes(detectedBrand.toLowerCase())
      ) {
        detectedProductName = `${detectedBrand} ${combinedFront}`;
      } else if (detectedBrand && combinedFront.toUpperCase().startsWith(detectedBrand.toUpperCase() + " ")) {
        detectedProductName =
          detectedBrand + combinedFront.slice(detectedBrand.length);
      } else {
        detectedProductName = combinedFront;
      }
    }
  }

  if (!detectedProductName) {
    const fallbackLines = text
      .split("\n")
      .map(cleanOcrLine)
      .filter(
        (l) =>
          l.length >= 6 &&
          !isGarbledOcrText(l) &&
          !CORPORATE_LINE_REGEX.test(l) &&
          !/\b\d{6}\b/.test(l)
      );
    detectedProductName = fallbackLines[0] || detectedBrand || null;
  }

  addField("product_name", detectedProductName, null, "front");

  // --- Build Non-Nutrition Statutory Text Pool ---
  const buildPanelStatutoryText = (panelFilter?: Set<string>): string => {
    if (!context.panelRecords || context.panelRecords.length === 0) return "";
    return context.panelRecords
      .filter((rec) => !panelFilter || panelFilter.has(rec.dbPanel) || panelFilter.has(rec.panel))
      .map((rec) => {
        const nutBox = nutritionMasks.get(rec) ?? null;
        const kept = rec.lines.filter((l) => !isLineInsideNutritionTable(l, nutBox));
        return clusterLinesIntoTableRows(kept)
          .map((r) => r.rowText)
          .join("\n");
      })
      .filter(Boolean)
      .join("\n");
  };

  const rotatedStripText = (context.panelRecords || [])
    .flatMap((rec) => rec.lines.filter((l) => l.isRotatedStrip).map((l) => l.text))
    .filter(Boolean)
    .join("\n");

  const nonNutDeclText = context.panelRecords
    ? buildPanelStatutoryText(new Set(["declaration", "full_pack"]))
    : stripNutritionLinesFromText([sections.declarationText, sections.fullPackText].filter(Boolean).join("\n"));

  const nonNutAllText = context.panelRecords
    ? buildPanelStatutoryText()
    : stripNutritionLinesFromText(text);

  const statutoryPrimary = [rotatedStripText, nonNutDeclText].filter(Boolean).join("\n");

  // --- MRP (2D paired first, then non-nutrition statutory lines, then front fallback) ---
  const pairedMrp = spatialPairs.get("mrp");
  let mrpMatchVal: string | null = pairedMrp?.value ?? null;
  let mrpPanel: PanelSource = pairedMrp?.panel ?? "declaration";

  if (!mrpMatchVal) {
    const mrpLabeledRegex =
      /(?:M\.?R\.?P\.?|Maximum\s+Retail\s+Price|MARR?S|VRP|MRB)(?![A-Za-z])[\s.,:\-]{0,12}(?:(?:Rs\.?|INR|[₹?€FR]|3(?=\s+\d))[\s.,:\-]{0,6})?(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?(?![\s]*(?:per|\/)\s*(?:g|gm|gms|kg|ml|l|unit|pc)\b)/i;
    const mrpStandaloneInclRegex =
      /\b(\d{1,5}(?:\.\d{1,2})?)\s*\/-\s*\(?\s*INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i;
    const mrpCurrencyInclRegex =
      /(?:Rs\.?|INR|[₹?€])\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-|\.)?\s*\(?\s*INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i;

    for (const src of [statutoryPrimary, nonNutAllText].filter(Boolean)) {
      const m =
        src.match(mrpLabeledRegex) ||
        src.match(mrpCurrencyInclRegex) ||
        src.match(mrpStandaloneInclRegex);
      if (m?.[1]) {
        mrpMatchVal = m[1].replace(/,/g, "");
        break;
      }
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
    const hasIncl = /INCL(?:USIVE)?\.?\s*(?:OF\s*)?ALL\s*TAX/i.test(statutoryPrimary || nonNutAllText || text);
    addField(
      "mrp",
      hasIncl ? `₹${mrpMatchVal} (incl. of all taxes)` : `₹${mrpMatchVal}`,
      null,
      mrpPanel,
      pairedMrp
    );
  } else {
    addField("mrp", null, null, "declaration");
  }

  // --- Unit Sale Price (USP) ---
  const pairedUsp = spatialPairs.get("unit_sale_price");
  let uspValue: string | null = pairedUsp?.value ?? null;
  if (!uspValue) {
    for (const src of [statutoryPrimary, nonNutAllText].filter(Boolean)) {
      const m =
        src.match(
          /(?:UNIT\s*SALE\s*PRICE|USP)[:\s(\n]{0,10}(?:(?:Rs\.?|INR|[₹?€FR])[\s.,:\-]{0,4})?(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER|\/)\s*(g|kg|ml|l|unit|pc)\b/i
        ) ||
        src.match(
          /(?:Rs\.?|INR|₹)\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:PER|\/)\s*(g|kg|ml|l|unit|pc)\b/i
        ) ||
        src.match(
          /\(?\s*(?:Rs\.?|INR|[₹?€FR])?\s*(0\.\d{1,2}|\d+\.\d{2})\s*(?:PER|\/)\s*(g|kg|ml|l)\s*\)?/i
        );
      if (m) {
        uspValue = `₹${m[1]} per ${m[2].toLowerCase()}`;
        break;
      }
    }
  }
  if (uspValue) {
    addField("unit_sale_price", uspValue, null, pairedUsp?.panel ?? "declaration", pairedUsp);
  }

  // --- Net Quantity (Strict "<number> <unit>" requirement, zero nutrition/serving contamination) ---
  const stripNutritionAmounts = (s: string) =>
    stripNutritionLinesFromText(s)
      .replace(
        /(?:NO\.?\s*OF\s*SERV(?:ES|INGS)|SERV(?:E|ING)\s*SIZE|PER\s*PACK|PER\s*\d+\s*(?:g|ml)|APPRO[X.]*)[^\n]{0,40}/gi,
        " "
      )
      .replace(/\b100\s*(?:g|ml)\b/gi, " ");

  const parseExplicitNetQty = (src: string): { value: string; unit: string } | null => {
    if (!src) return null;
    // Multipack explicit total: "1 kg (200 g x 5 Units)"
    const multipack = src.match(
      /Net\s*(?:Wt|Weight|Qty|Quantity|Content)\.?\s*[:\-]?\s*(?:\n\s*)?(\d+(?:\.\d+)?)\s*(g|gm|gms|kg|ml|l|ltr|litre|pieces?|pcs?|nos?|units?)\s*\([^)]*[x×*]/i
    );
    if (multipack) {
      return formatNormalizedQty(multipack[1], multipack[2]);
    }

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
      if (unit === "g" && (val < 5 || val === 100)) continue;
      if (unit === "ml" && (val < 10 || val === 100)) continue;

      return formatNormalizedQty(m[1], m[2]);
    }
    return null;
  };

  const pairedNetQty = spatialPairs.get("net_quantity");
  const netQtyPriority1 =
    parseExplicitNetQty(sections.frontText) ||
    parseExplicitNetQty(nonNutDeclText) ||
    parseExplicitNetQty(sections.ingredientsText) ||
    (pairedNetQty ? { value: pairedNetQty.value, unit: pairedNetQty.unit || "g" } : null);

  const netQtyResult =
    netQtyPriority1 ||
    parseStandaloneNetQty(sections.frontText) ||
    parseStandaloneNetQty(nonNutDeclText);

  const netQtyPanel: PanelSource = pairedNetQty?.panel
    ? pairedNetQty.panel
    : sections.frontText.trim()
      ? "front"
      : nonNutDeclText.trim()
        ? "declaration"
        : "front";

  if (netQtyResult) {
    addField("net_quantity", netQtyResult.value, netQtyResult.unit, netQtyPanel, pairedNetQty);
  } else {
    addField("net_quantity", null, null, "front");
  }

  const serveSizeMatch = text.match(/SERV(?:E|ING)\s*SIZE[:\s]*(\d+(?:\.\d+)?\s*(?:g|ml))/i);
  if (serveSizeMatch) {
    addField("serving_size", serveSizeMatch[1], null, "nutrition");
  }

  // --- FSSAI License Collection (Corporate Central/State over N1-N9 Plant Table) ---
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

  // --- Manufacturer / Packer / Marketer Address (100% General-Purpose) ---
  const declAndIngText = [sections.declarationText, sections.ingredientsText, text]
    .filter(Boolean)
    .join("\n");

  const addressBlockMatch = declAndIngText.match(
    /([A-Z][A-Z0-9\s.,&\-]{4,80}(?:PVT\.?\s*LTD\.?|HOLDINGS|FOODS|INDUSTRIES|LIMITED|LLP|BAKERY|DAIRY)[^\n]*(?:\n(?!(?:Mkt\.?\s*Lic|N[1-9]\s*Lic|FSSAI|CALL\s*US|CONSUMER|MRP|BATCH))[^\n]*(?:PIN|INDIA|[A-Z]{3,}\s*-\s*\d{6}|\d{6})[^\n]*){0,2}|\b[A-Z]{4,}\s*-\s*\d{6}[^\n]*)/i
  );
  const mfgMatch = declAndIngText.match(
    /\b(?:M(?:fg|ig|io)\.?|Manufactured|Packed|Marketed|Imported)\s*(?:&\s*(?:Mkt|Packed)\.?|,\s*(?:Packed|Marketed))?\s+by\b[:\s]+([^\n]{5,140}(?:\n(?!(?:Mkt\.?\s*Lic|N[1-9]\s*Lic|FSSAI|CALL\s*US|CONSUMER|MRP|BATCH|PACKED\s+ON|USE\s+BY))[^\n]{5,100})?)/i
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

  // --- Date of Manufacture & Use By / Best Before (2D Paired + Chronological Two-Date Pairing) ---
  let dateSource = [rotatedStripText, nonNutDeclText].filter(Boolean).join("\n") || nonNutAllText;
  dateSource = dateSource.replace(/\b\d{14}\b/g, " ").replace(/\b8\s*90\d{4}\s*\d{6}\b/g, " ");
  for (const licDigits of allFssaiDigitSet) {
    dateSource = dateSource.replace(new RegExp(licDigits, "g"), " ");
  }

  const sanitizedAllTextForDate = nonNutAllText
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
    /(?:Date\s*of\s*(?:Mfg|Manufacturing|Manufacture|Packing|Pack)|Mfg\.?\s*(?:Dt|Date)|MFD|DOM|PKD|PACKED(?:\s*ON)?)(?:[.,:\s&A-Z]{0,20}?)(\d{1,2}[\s/.\-]\d{1,2}[\s/.\-]\d{2,4}|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*\s+\d{2,4}|\d{2}[/.\-]\d{2,4}|\b[0-3]\d[01]\d[2-3]\d\b)/i;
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

  const MAX_SHELF_LIFE_MS = 5 * 365.25 * 24 * 60 * 60 * 1000;
  const collectCalendarDates = (src: string) => {
    const map = new Map<number, { text: string; ms: number }>();
    for (const m of src.matchAll(
      /\b(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*\s+\d{2,4}|\d{2}[/.\-]20\d{2})\b/gi
    )) {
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

  const pairedDom = spatialPairs.get("date_of_manufacture");
  const pairedBb = spatialPairs.get("best_before");

  let bbValue = pairedBb?.value || validateDateCandidate(bbMatch?.[1]);
  let domValue =
    pairedDom?.value ||
    validateDateCandidate(domMatch?.[1]) ||
    pairFirst ||
    (chronoFirst && (chronoFirst !== bbValue || sortedStatutoryDates.length >= 2)
      ? chronoFirst
      : null);

  if (!bbValue || bbValue === domValue) {
    bbValue = pairSecond || chronoSecond || bbValue;
  }
  if (!domValue && chronoFirst && chronoSecond && bbValue === chronoSecond) {
    domValue = chronoFirst;
  }
  if (domValue && bbValue && domValue === bbValue) {
    if (pairedBb || bbMatch) {
      domValue = null;
    }
  }

  if (domValue && bbValue) {
    const dMs = parseComparableDateMs(domValue);
    const bMs = parseComparableDateMs(bbValue);
    if (dMs !== null && bMs !== null && dMs > bMs) {
      [domValue, bbValue] = [bbValue, domValue];
    }
  }

  addField("date_of_manufacture", domValue || null, null, pairedDom?.panel ?? "declaration", pairedDom);
  addField("best_before", bbValue || null, null, pairedBb?.panel ?? "declaration", pairedBb);

  // --- Batch Number (2D paired + prose exclusion + plant-coded batch support) ---
  const pairedBatch = spatialPairs.get("batch_number");
  let batchValue: string | null = pairedBatch?.value ?? null;

  if (!batchValue) {
    const hasDeclOrNutrition = Boolean(
      sections.declarationText.trim() || sections.nutritionText.trim() || rotatedStripText.trim()
    );
    const rawBatchPool = hasDeclOrNutrition
      ? [rotatedStripText, nonNutDeclText, sections.frontText].filter(Boolean).join("\n")
      : [sections.fullPackText, sections.frontText, sections.ingredientsText].filter(Boolean).join("\n") ||
        nonNutAllText;

    let batchSearchText = stripBatchProseSentences(rawBatchPool)
      .replace(/\b\d{14}\b/g, " ")
      .replace(/\b8\s*90\d{4}\s*\d{6}\b/g, " ");
    for (const licDigits of allFssaiDigitSet) {
      batchSearchText = batchSearchText.replace(new RegExp(licDigits, "g"), " ");
    }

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

    let labeledBatchValue: string | null = null;
    const batchLines = batchSearchText.split("\n").map((l) => l.trim());
    const batchLabelRx =
      /(?:PKD\s*&\s*B[.,]?\s*No\.?|Batch\s*(?:No\.?|Code)?|Lot\s*(?:No\.?|Code)?|B[.,]?\s*No\.?|L[.,]?\s*No\.?|\bBN\b)[.:;\s]*(.*)$/i;

    for (let idx = 0; idx < batchLines.length; idx++) {
      const line = batchLines[idx];
      const lm = line.match(batchLabelRx);
      if (!lm) continue;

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

    batchValue =
      (plantBatchValue && (!labeledBatchValue || !/\bN[1-9]\b/i.test(labeledBatchValue))
        ? plantBatchValue
        : labeledBatchValue || plantBatchValue) || null;
  }

  if (batchValue && isValidBatchCode(batchValue)) {
    addField("batch_number", batchValue, null, pairedBatch?.panel ?? "declaration", pairedBatch);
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
  lines: Array<{
    text: string;
    confidence: number;
    bbox: SpatialBBox;
    isRotatedStrip?: boolean;
    fromDotMatrixPass?: boolean;
  }>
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
