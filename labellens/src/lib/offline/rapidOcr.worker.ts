/// <reference lib="webworker" />
/**
 * rapidOcr.worker.ts — Dedicated Web Worker for RapidOCR PP-OCRv4 ONNX Inference
 *
 * Runs ALL image decoding (createImageBitmap), OffscreenCanvas preprocessing,
 * dot-matrix morphological bridging, DBNet++ text detection, 0°/180° cls,
 * 90°/270° rotated strip recovery, and CTC recognition off the main React UI thread.
 */

import type * as OrtTypes from "onnxruntime-web";
import {
  buildRapidCharTable,
  enhanceContrastInPlace,
  enhanceDotMatrixInPlace,
} from "./rapidOcrPostProcess";
import {
  runRapidOcrOnRaster,
  type CropRequest,
  type DetectedSpatialLine,
  type ImageRasterAdapter,
  type RasterBuffer,
} from "./rapidOcrCore";

export type OfflineWorkerProgressStage =
  | "initializing_models"
  | "reading_panel"
  | "rectifying_strips"
  | "verifying_rules";

export interface WorkerProgressEvent {
  type: "progress";
  requestId: string;
  stage: OfflineWorkerProgressStage;
  panel?: string;
  percent: number;
  message: string;
}

export interface WorkerOcrPanelInput {
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  buffer: ArrayBuffer;
  mimeType: string;
}

export interface WorkerOcrPanelOutput {
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  width: number;
  height: number;
  lines: DetectedSpatialLine[];
  rawText: string;
  avgConfidence: number;
}

export type WorkerInboundMessage =
  | { type: "warmup"; requestId: string }
  | { type: "ocr"; requestId: string; panels: WorkerOcrPanelInput[] };

export type WorkerOutboundMessage =
  | WorkerProgressEvent
  | { type: "ready"; requestId: string; provider: string }
  | {
      type: "result";
      requestId: string;
      provider: string;
      panels: WorkerOcrPanelOutput[];
      processingTimeMs: number;
    }
  | { type: "error"; requestId: string; error: string };

interface LoadedModels {
  ort: typeof OrtTypes;
  detSession: OrtTypes.InferenceSession;
  clsSession: OrtTypes.InferenceSession;
  recSession: OrtTypes.InferenceSession;
  charTable: string[];
  provider: string;
}

let modelPromise: Promise<LoadedModels> | null = null;
let cachedOrt: typeof OrtTypes | null = null;

async function getOrt(): Promise<typeof OrtTypes> {
  if (cachedOrt) return cachedOrt;
  const runtimeUrl = new URL("/ort/ort.all.min.mjs", self.location.origin).href;
  const mod = (await import(/* webpackIgnore: true */ runtimeUrl)) as typeof OrtTypes;
  mod.env.wasm.wasmPaths = new URL("/ort/", self.location.origin).href;
  mod.env.wasm.numThreads = 1;
  mod.env.wasm.simd = true;
  cachedOrt = mod;
  return mod;
}

async function fetchLocalAssetArrayBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url, { cache: "force-cache" });
  if (!res.ok) {
    throw new Error(`Failed to fetch local RapidOCR asset ${url}: HTTP ${res.status}`);
  }
  return res.arrayBuffer();
}

async function fetchLocalAssetText(url: string): Promise<string> {
  const res = await fetch(url, { cache: "force-cache" });
  if (!res.ok) {
    throw new Error(`Failed to fetch local RapidOCR dict ${url}: HTTP ${res.status}`);
  }
  return res.text();
}

async function loadModels(): Promise<LoadedModels> {
  if (modelPromise) return modelPromise;

  modelPromise = (async () => {
    const ort = await getOrt();

    const [detBytes, clsBytes, recBytes, dictText] = await Promise.all([
      fetchLocalAssetArrayBuffer("/rapidocr/ch_PP-OCRv4_det_infer.onnx"),
      fetchLocalAssetArrayBuffer("/rapidocr/ch_ppocr_mobile_v2.0_cls_infer.onnx"),
      fetchLocalAssetArrayBuffer("/rapidocr/en_PP-OCRv4_rec_infer.onnx"),
      fetchLocalAssetText("/rapidocr/en_dict.txt"),
    ]);

    const hasWebGpu = typeof (navigator as Navigator & { gpu?: unknown }).gpu !== "undefined";
    const providerCandidates: Array<{ label: string; eps: string[] }> = hasWebGpu
      ? [
          { label: "webgpu+wasm", eps: ["webgpu", "wasm"] },
          { label: "wasm", eps: ["wasm"] },
        ]
      : [{ label: "wasm", eps: ["wasm"] }];

    let detSession: OrtTypes.InferenceSession | null = null;
    let clsSession: OrtTypes.InferenceSession | null = null;
    let recSession: OrtTypes.InferenceSession | null = null;
    let activeProvider = "wasm";
    let lastErr: Error | null = null;

    for (const candidate of providerCandidates) {
      try {
        detSession = await ort.InferenceSession.create(detBytes, {
          executionProviders: candidate.eps,
          graphOptimizationLevel: "all",
        });
        clsSession = await ort.InferenceSession.create(clsBytes, {
          executionProviders: candidate.eps,
          graphOptimizationLevel: "all",
        });
        recSession = await ort.InferenceSession.create(recBytes, {
          executionProviders: candidate.eps,
          graphOptimizationLevel: "all",
        });
        activeProvider = candidate.label;
        break;
      } catch (err) {
        lastErr = err as Error;
        try {
          await detSession?.release();
        } catch {}
        try {
          await clsSession?.release();
        } catch {}
        try {
          await recSession?.release();
        } catch {}
        detSession = null;
        clsSession = null;
        recSession = null;
      }
    }

    if (!detSession || !clsSession || !recSession) {
      throw new Error(`RapidOCR ONNX initialization failed: ${lastErr?.message || "unknown error"}`);
    }

    const charTable = buildRapidCharTable(dictText, 97);
    return { ort, detSession, clsSession, recSession, charTable, provider: activeProvider };
  })().catch((err) => {
    modelPromise = null;
    throw err;
  });

  return modelPromise;
}

// ─── OffscreenCanvas Raster Adapter ───────────────────────────────────────────

function createOffscreenBitmapAdapter(bitmap: ImageBitmap): ImageRasterAdapter {
  const origWidth = Math.max(1, bitmap.width);
  const origHeight = Math.max(1, bitmap.height);

  const detCanvas = new OffscreenCanvas(1, 1);
  const recCanvas = new OffscreenCanvas(1, 1);

  return {
    origWidth,
    origHeight,

    async renderScaledDet(
      detW: number,
      detH: number,
      contrastMode: "gentle" | "inkjet" = "gentle"
    ): Promise<RasterBuffer> {
      detCanvas.width = detW;
      detCanvas.height = detH;
      const ctx = detCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, detW, detH);
      ctx.drawImage(bitmap, 0, 0, detW, detH);
      const imgData = ctx.getImageData(0, 0, detW, detH);
      enhanceContrastInPlace(imgData.data, detW, detH, contrastMode);
      return { rgba: imgData.data, width: detW, height: detH };
    },

    async renderSubRegion(
      cropX: number,
      cropY: number,
      cropW: number,
      cropH: number,
      targetW: number,
      targetH: number
    ): Promise<RasterBuffer> {
      detCanvas.width = targetW;
      detCanvas.height = targetH;
      const ctx = detCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(bitmap, cropX, cropY, cropW, cropH, 0, 0, targetW, targetH);
      const imgData = ctx.getImageData(0, 0, targetW, targetH);
      return { rgba: imgData.data, width: targetW, height: targetH };
    },

    async renderMarginRotated(
      cropX: number,
      cropY: number,
      cropW: number,
      cropH: number,
      targetDetW: number,
      targetDetH: number,
      rotateDeg: 90 | 270
    ): Promise<RasterBuffer> {
      detCanvas.width = targetDetW;
      detCanvas.height = targetDetH;
      const ctx = detCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.save();
      ctx.clearRect(0, 0, targetDetW, targetDetH);
      ctx.translate(targetDetW / 2, targetDetH / 2);
      ctx.rotate((rotateDeg * Math.PI) / 180);
      ctx.drawImage(
        bitmap,
        cropX,
        cropY,
        cropW,
        cropH,
        -targetDetH / 2,
        -targetDetW / 2,
        targetDetH,
        targetDetW
      );
      ctx.restore();
      const imgData = ctx.getImageData(0, 0, targetDetW, targetDetH);
      return { rgba: imgData.data, width: targetDetW, height: targetDetH };
    },

    async renderRecCrop(req: CropRequest): Promise<{
      rgba: Uint8ClampedArray;
      contentWidth: number;
      tensorWidth: number;
      height: number;
    }> {
      const targetH = req.targetHeight;
      const isRotated90or270 = req.extraRotateDeg === 90 || req.extraRotateDeg === 270;

      const srcW = Math.max(4, req.rectifyAngleRad !== 0 ? req.obbW : req.x1 - req.x0);
      const srcH = Math.max(4, req.rectifyAngleRad !== 0 ? req.obbH : req.y1 - req.y0);
      const effW = isRotated90or270 ? srcH : srcW;
      const effH = isRotated90or270 ? srcW : srcH;

      const proportionalW = Math.max(16, Math.round((effW / Math.max(1, effH)) * targetH));
      const contentWidth = Math.min(960, proportionalW);
      const tensorWidth = Math.max(48, Math.ceil(contentWidth / 8) * 8);

      recCanvas.width = contentWidth;
      recCanvas.height = targetH;
      const ctx = recCanvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("OffscreenCanvas 2D context unavailable");

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, contentWidth, targetH);

      ctx.save();
      ctx.translate(contentWidth / 2, targetH / 2);

      const scaleX = contentWidth / effW;
      const scaleY = targetH / effH;
      ctx.scale(scaleX, scaleY);

      if (req.extraRotateDeg !== 0) {
        ctx.rotate((req.extraRotateDeg * Math.PI) / 180);
      }
      if (req.rectifyAngleRad !== 0) {
        ctx.rotate(req.rectifyAngleRad);
      }

      ctx.drawImage(
        bitmap,
        req.x0,
        req.y0,
        Math.max(1, req.x1 - req.x0),
        Math.max(1, req.y1 - req.y0),
        -(req.x1 - req.x0) / 2,
        -(req.y1 - req.y0) / 2,
        Math.max(1, req.x1 - req.x0),
        Math.max(1, req.y1 - req.y0)
      );
      ctx.restore();

      const imgData = ctx.getImageData(0, 0, contentWidth, targetH);
      if (req.contrastMode === "dot_matrix") {
        enhanceDotMatrixInPlace(imgData.data, contentWidth, targetH);
      } else if (req.contrastMode && req.contrastMode !== "none") {
        enhanceContrastInPlace(imgData.data, contentWidth, targetH, req.contrastMode);
      }

      return {
        rgba: imgData.data,
        contentWidth,
        tensorWidth,
        height: targetH,
      };
    },
  };
}

// ─── Worker Message Handler ───────────────────────────────────────────────────

function postMsg(msg: WorkerOutboundMessage) {
  self.postMessage(msg);
}

self.onmessage = async (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === "warmup") {
    try {
      postMsg({
        type: "progress",
        requestId: msg.requestId,
        stage: "initializing_models",
        percent: 5,
        message: "Warming up local RapidOCR ONNX engine...",
      });
      const models = await loadModels();
      postMsg({ type: "ready", requestId: msg.requestId, provider: models.provider });
    } catch (err) {
      postMsg({
        type: "error",
        requestId: msg.requestId,
        error: (err as Error).message || "Worker warmup failed",
      });
    }
    return;
  }

  if (msg.type === "ocr") {
    const startMs = performance.now();
    try {
      postMsg({
        type: "progress",
        requestId: msg.requestId,
        stage: "initializing_models",
        percent: 8,
        message: "Initializing local RapidOCR ONNX engine...",
      });

      const models = await loadModels();
      const outputs: WorkerOcrPanelOutput[] = [];
      const totalPanels = Math.max(1, msg.panels.length);

      for (let i = 0; i < msg.panels.length; i++) {
        const panelInput = msg.panels[i];
        const panelLabel = panelInput.panel
          .replace(/_/g, " ")
          .replace(/\b\w/g, (c) => c.toUpperCase());
        const basePct = 15 + Math.round((i / totalPanels) * 75);
        const spanPct = Math.round(75 / totalPanels);

        postMsg({
          type: "progress",
          requestId: msg.requestId,
          stage: "reading_panel",
          panel: panelInput.panel,
          percent: basePct,
          message: `Reading ${panelLabel} panel...`,
        });

        const blob = new Blob([panelInput.buffer], {
          type: panelInput.mimeType || "image/jpeg",
        });
        const bitmap = await createImageBitmap(blob);

        try {
          const adapter = createOffscreenBitmapAdapter(bitmap);
          const result = await runRapidOcrOnRaster({
            ort: models.ort,
            detSession: models.detSession,
            clsSession: models.clsSession,
            recSession: models.recSession,
            charTable: models.charTable,
            adapter,
            panel: panelInput.panel,
            dbPanel: panelInput.dbPanel,
            onBoxProgress: (frac) => {
              const stage: OfflineWorkerProgressStage =
                frac >= 0.72 ? "rectifying_strips" : "reading_panel";
              const msgText =
                frac >= 0.82
                  ? `Recovering rotated ${panelLabel} statutory strip...`
                  : frac >= 0.72
                    ? `Enhancing ${panelLabel} dot-matrix stamp...`
                    : `Reading ${panelLabel} panel...`;
              postMsg({
                type: "progress",
                requestId: msg.requestId,
                stage,
                panel: panelInput.panel,
                percent: Math.min(92, basePct + Math.round(frac * spanPct)),
                message: msgText,
              });
            },
          });

          outputs.push({
            panel: panelInput.panel,
            dbPanel: panelInput.dbPanel,
            width: adapter.origWidth,
            height: adapter.origHeight,
            lines: result.lines,
            rawText: result.rawText,
            avgConfidence: result.avgConfidence,
          });
        } finally {
          bitmap.close();
        }
      }

      postMsg({
        type: "progress",
        requestId: msg.requestId,
        stage: "verifying_rules",
        percent: 96,
        message: "Verifying rules...",
      });

      postMsg({
        type: "result",
        requestId: msg.requestId,
        provider: models.provider,
        panels: outputs,
        processingTimeMs: Math.round(performance.now() - startMs),
      });
    } catch (err) {
      postMsg({
        type: "error",
        requestId: msg.requestId,
        error: (err as Error).message || "Offline RapidOCR ONNX inference failed",
      });
    }
  }
};
