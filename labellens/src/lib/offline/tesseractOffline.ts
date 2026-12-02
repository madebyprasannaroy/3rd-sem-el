/**
 * tesseractOffline.ts — Unified Offline Scene-Text OCR Facade
 *
 * Primary Engine: PaddleOCR PP-OCRv5 Mobile ONNX running inside a dedicated
 * non-blocking Web Worker (`offlineOcr.worker.ts`) via WebGPU -> SIMD WASM,
 * zero external CDN/network fetches, and automatic 90°/270° rotated statutory strip recovery.
 *
 * Automatic Fallback Engine: Local Tesseract.js Web Worker (`/tesseract/worker.min.js`)
 * if a legacy browser lacks OffscreenCanvas / Web Worker ONNX capabilities.
 */

import type { ExtractionResponse } from "@/core/geminiExtractor";
import { normalizePanelForDb } from "@/core/uploadValidation";
import {
  buildPanelSpatialRecord,
  extractFieldsFromSpatialOcr,
  type OfflineParseContext,
  type PanelSpatialRecord,
  type ParsedField,
} from "./offlineFieldParser";
import {
  prewarmOfflineOcrWorker,
  runPaddleOnnxInWorker,
  terminateOfflineOcrWorker,
  type OfflineOcrProgress,
} from "./offlineOcrEngine";

export type { OfflineOcrProgress };
export { prewarmOfflineOcrWorker };

// ─── Types (100% Backward-Compatible) ─────────────────────────────────────────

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
  /** Per-word/line results with confidence (0–100) and bounding box */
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
  engine?: "paddle_onnx" | "tesseract_fallback";
  /** Runtime execution provider */
  provider?: string;
}

export interface RunOfflineOcrOptions {
  /** Verified optical barcode decoded on-device (used solely as brand/title fallback hint if front foil OCR fails) */
  barcode?: string;
  /** Optional consumer brand hint */
  brandHint?: string;
  /** Real-time non-blocking progress stream from the OCR Web Worker */
  onProgress?: (progress: OfflineOcrProgress) => void;
}

// ─── Non-Blocking Canvas Helper (No Main-Thread Pixel Loops) ──────────────────

const MAX_DIMENSION = 1800;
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
          // Hardware-accelerated GPU canvas filter (zero synchronous main-thread pixel loops)
          ctx.filter = "grayscale(100%) contrast(122%)";

          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          if (rotationDeg !== 0) {
            ctx.rotate((rotationDeg * Math.PI) / 180);
          }
          ctx.drawImage(img, -scaledW / 2, -scaledH / 2, scaledW, scaledH);
          ctx.restore();
          ctx.filter = "none";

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
 * Resize/rotate image blob using GPU-accelerated canvas drawing without main-thread pixel loops.
 */
export async function preprocessImage(
  imageSource: Blob | string,
  rotationDeg: 0 | 90 | 180 | 270 = 0
): Promise<Blob> {
  const res = await preprocessImageWithDims(imageSource, rotationDeg);
  return res.blob;
}

// ─── Tesseract Fallback Worker Management ─────────────────────────────────────

let tesseractWorkerInstance: any = null;
let tesseractWorkerUsesSimd = false;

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

async function getTesseractWorker(): Promise<any> {
  if (tesseractWorkerInstance) return tesseractWorkerInstance;

  const preferSimd = detectWasmSimd();
  try {
    const worker = await createTesseractWorker(preferSimd);
    tesseractWorkerInstance = worker;
    tesseractWorkerUsesSimd = preferSimd;
    return worker;
  } catch (simdErr) {
    if (!preferSimd) throw simdErr;
    const fallbackWorker = await createTesseractWorker(false);
    tesseractWorkerInstance = fallbackWorker;
    tesseractWorkerUsesSimd = false;
    return fallbackWorker;
  }
}

/** Terminate all cached offline OCR workers (PaddleOCR ONNX + Tesseract fallback). */
export async function terminateWorker(): Promise<void> {
  terminateOfflineOcrWorker();
  if (tesseractWorkerInstance) {
    try {
      await tesseractWorkerInstance.terminate();
    } catch {}
    tesseractWorkerInstance = null;
  }
}

// ─── Structured Field Extraction (Delegates to Spatial Parser) ─────────────────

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

// ─── Tesseract Fallback Execution ─────────────────────────────────────────────

function scoreTesseractResult(data: any): number {
  const words: any[] = data?.words || [];
  const goodWords = words.filter(
    (w) =>
      typeof w?.text === "string" &&
      /[a-zA-Z0-9]{2,}/.test(w.text) &&
      (w.confidence ?? 0) >= 45
  );
  return goodWords.length * 10 + (typeof data?.confidence === "number" ? data.confidence : 0);
}

async function runTesseractFallback(
  images: { panel: string; dataUrl: string }[],
  onProgress?: (progress: OfflineOcrProgress) => void
): Promise<{
  panelRecords: PanelSpatialRecord[];
  words: TesseractWordResult[];
  blocks: TesseractBlockResult[];
  combinedText: string;
  avgConfidence: number;
}> {
  let worker = await getTesseractWorker();
  const panelRecords: PanelSpatialRecord[] = [];
  const allWords: TesseractWordResult[] = [];
  const allBlocks: TesseractBlockResult[] = [];
  let combinedText = "";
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
      if (tesseractWorkerUsesSimd) {
        await terminateWorker();
        worker = await createTesseractWorker(false);
        tesseractWorkerInstance = worker;
        tesseractWorkerUsesSimd = false;
        const result = await worker.recognize(input);
        return { result, width, height };
      }
      throw recErr;
    }
  }

  for (let i = 0; i < images.length; i++) {
    const image = images[i];
    onProgress?.({
      stage: "fallback_tesseract",
      panel: image.panel,
      percent: 15 + Math.round((i / Math.max(1, images.length)) * 75),
      message: `Reading ${image.panel} panel (Tesseract fallback)...`,
    });

    let best = await recognizeWithRotation(image.dataUrl, 0);
    let bestScore = scoreTesseractResult(best.result?.data);
    const initialConf = best.result?.data?.confidence ?? 0;

    if (bestScore < 850 || initialConf < 58) {
      for (const angle of [270, 90] as const) {
        try {
          const candidate = await recognizeWithRotation(image.dataUrl, angle);
          const candidateScore = scoreTesseractResult(candidate.result?.data);
          if (candidateScore > bestScore * 1.1) {
            best = candidate;
            bestScore = candidateScore;
          }
        } catch {
          // Keep current best
        }
      }
    }

    const bestResult = best.result;
    let panelWidth = best.width;
    let panelHeight = best.height;
    const spatialLines: Array<{
      text: string;
      confidence: number;
      bbox: { x0: number; y0: number; x1: number; y1: number };
    }> = [];

    if (bestResult?.data?.lines) {
      for (const l of bestResult.data.lines) {
        if (l?.bbox) {
          panelWidth = Math.max(panelWidth, l.bbox.x1 || 1);
          panelHeight = Math.max(panelHeight, l.bbox.y1 || 1);
        }
        if (l?.text?.trim()) {
          spatialLines.push({
            text: l.text.trim(),
            confidence: Math.max(0, Math.min(1, (Number(l.confidence) || 0) / 100)),
            bbox: l.bbox || { x0: 0, y0: 0, x1: panelWidth, y1: 32 },
          });
        }
      }
    }

    if (bestResult?.data?.blocks) {
      for (const b of bestResult.data.blocks) {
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
        allWords.push({
          text: w.text,
          confidence: w.confidence,
          bbox: w.bbox,
        });
        totalConfidence += w.confidence;
        wordCount++;
      }
    }

    const rec = buildPanelSpatialRecord(image.panel, panelWidth, panelHeight, spatialLines);
    panelRecords.push(rec);
    const panelText = bestResult?.data?.text || rec.rawText;
    if (panelText) {
      combinedText += `\n--- ${image.panel.toUpperCase()} ---\n${panelText}\n`;
    }
  }

  return {
    panelRecords,
    words: allWords,
    blocks: allBlocks,
    combinedText,
    avgConfidence: wordCount > 0 ? totalConfidence / wordCount : 0,
  };
}

// ─── Main Offline OCR Entrypoint ──────────────────────────────────────────────

/**
 * Run full offline scene-text OCR extraction on one or more packaging panels.
 * Runs PaddleOCR PP-OCRv5 Mobile ONNX inside a dedicated non-blocking Web Worker
 * with automatic rotated statutory strip recovery and calibrated confidence.
 * Falls back cleanly to local Tesseract worker if ONNX Worker fails on any device.
 */
export async function runOfflineOCR(
  images: { panel: string; dataUrl: string }[],
  options: RunOfflineOcrOptions = {}
): Promise<OfflineOCRResult> {
  const startTime = performance.now();

  if (images.length === 0) {
    throw new Error("No images provided for offline OCR.");
  }

  let panelRecords: PanelSpatialRecord[] = [];
  let words: TesseractWordResult[] = [];
  let blocks: TesseractBlockResult[] = [];
  let combinedText = "";
  let avgConfidence = 0;
  let engine: "paddle_onnx" | "tesseract_fallback" = "paddle_onnx";
  let provider = "wasm";

  try {
    const onnxRes = await runPaddleOnnxInWorker(images, options.onProgress);
    engine = onnxRes.engine;
    provider = onnxRes.provider;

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

    combinedText = textParts.join("\n\n");
    avgConfidence = lineCount > 0 ? confSum / lineCount : 0;
  } catch (onnxErr) {
    console.warn("PaddleOCR ONNX Web Worker unavailable, falling back to local Tesseract worker:", onnxErr);
    engine = "tesseract_fallback";
    provider = "tesseract-wasm";

    options.onProgress?.({
      stage: "fallback_tesseract",
      percent: 12,
      message: "Using local Tesseract fallback worker...",
    });

    const tess = await runTesseractFallback(images, options.onProgress);
    panelRecords = tess.panelRecords;
    words = tess.words;
    blocks = tess.blocks;
    combinedText = tess.combinedText;
    avgConfidence = tess.avgConfidence;
  }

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
    engine,
    provider,
  };
}
