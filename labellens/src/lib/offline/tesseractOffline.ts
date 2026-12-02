/**
 * tesseractOffline.ts — Backward-Compatible Facade for Pure RapidOCR ONNX Offline OCR
 *
 * Exports the `runOfflineOCR`, `prewarmOfflineOcrWorker`, `terminateWorker`, and
 * `extractFieldsFromText` contract expected by `NewScanClient.tsx` and tests, backed
 * exclusively by the self-hosted RapidOCR PP-OCRv4 ONNX Web Worker (`rapidOcr.worker.ts`)
 * via WebGPU -> SIMD WASM with ZERO Tesseract.js or CDN dependencies.
 */

import type { ExtractionResponse } from "@/core/geminiExtractor";
import { normalizePanelForDb } from "@/core/uploadValidation";
import {
  buildPanelSpatialRecord,
  extractFieldsFromSpatialOcr,
  type OfflineParseContext,
  type PanelSpatialRecord,
  type ParsedField,
} from "./rapidFieldParser";
import {
  prewarmOfflineOcrWorker,
  runRapidOcrInWorker,
  terminateOfflineOcrWorker,
  type OfflineOcrProgress,
} from "./rapidOcrEngine";

export type { OfflineOcrProgress };
export { prewarmOfflineOcrWorker };

// ─── Backward-Compatible Types ────────────────────────────────────────────────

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
  /** Per-line results with confidence (0–100) and bounding box */
  words: TesseractWordResult[];
  /** Block/line-level results with confidence (0–100) and bounding box */
  blocks: TesseractBlockResult[];
  /** Average confidence across recognized items (0–100) */
  avgConfidence: number;
  /** Processing time in milliseconds */
  processingTimeMs: number;
  /** Structured extraction result compatible with the online engine */
  extraction: ExtractionResponse;
  /** Fields flagged as NEEDS_REVIEW */
  reviewFlags: string[];
  /** Active offline OCR engine used */
  engine?: "rapidocr_onnx";
  /** Runtime execution provider */
  provider?: string;
}

export interface RunOfflineOcrOptions {
  /** Verified optical barcode decoded on-device */
  barcode?: string;
  /** Optional consumer brand hint */
  brandHint?: string;
  /** Real-time non-blocking progress stream from the RapidOCR Web Worker */
  onProgress?: (progress: OfflineOcrProgress) => void;
}

/** Terminate the cached RapidOCR ONNX Web Worker. */
export async function terminateWorker(): Promise<void> {
  terminateOfflineOcrWorker();
}

/**
 * Extracts structured compliance & consumer fields from raw OCR text or spatial records.
 */
export function extractFieldsFromText(
  rawText: string,
  avgConfidence: number,
  context?: OfflineParseContext
): {
  fields: ParsedField[];
  reviewFlags: string[];
  brand?: string | null;
  vegStatus?: "veg" | "non_veg" | "uncertain";
} {
  return extractFieldsFromSpatialOcr(rawText, avgConfidence, context);
}

/**
 * Run full 100% browser-offline RapidOCR PP-OCRv4 ONNX extraction on packaging panels.
 */
export async function runOfflineOCR(
  images: { panel: string; dataUrl: string }[],
  options: RunOfflineOcrOptions = {}
): Promise<OfflineOCRResult> {
  const startTime = performance.now();

  if (images.length === 0) {
    throw new Error("No images provided for offline OCR.");
  }

  const onnxRes = await runRapidOcrInWorker(images, options.onProgress);

  const panelRecords: PanelSpatialRecord[] = [];
  const words: TesseractWordResult[] = [];
  const blocks: TesseractBlockResult[] = [];
  let confSum = 0;
  let lineCount = 0;
  const textParts: string[] = [];

  for (const p of onnxRes.panels) {
    const rec = buildPanelSpatialRecord(p.panel, p.width, p.height, p.lines);
    panelRecords.push(rec);

    const panelBody = rec.rawText || p.rawText;
    if (panelBody) {
      textParts.push(`--- ${p.panel.toUpperCase()} ---\n${panelBody}`);
    }

    for (const l of p.lines) {
      const conf100 = Math.round(l.confidence * 1000) / 10;
      words.push({ text: l.text, confidence: conf100, bbox: l.bbox });
      blocks.push({ text: l.text, confidence: conf100, bbox: l.bbox });
      confSum += conf100;
      lineCount++;
    }
  }

  const combinedText = textParts.join("\n\n");
  const avgConfidence = lineCount > 0 ? confSum / lineCount : 0;

  options.onProgress?.({
    stage: "verifying_rules",
    percent: 96,
    message: "Verifying rules...",
  });

  const { fields, reviewFlags, brand: detectedBrand, vegStatus } = extractFieldsFromSpatialOcr(
    combinedText,
    avgConfidence,
    {
      barcode: options.barcode,
      brandHint: options.brandHint,
      panelRecords,
    }
  );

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
    fields: fields.map((f) => ({
      key: f.key,
      value: f.value,
      unit: f.unit,
      confidence: f.confidence,
      status: f.status,
      panel_source: f.panel_source,
      bounding_box: f.bounding_box,
    })),
  };

  const processingTimeMs = Math.round(performance.now() - startTime);

  return {
    rawText: combinedText.trim(),
    words,
    blocks,
    avgConfidence,
    processingTimeMs,
    extraction,
    reviewFlags,
    engine: onnxRes.engine,
    provider: onnxRes.provider,
  };
}
