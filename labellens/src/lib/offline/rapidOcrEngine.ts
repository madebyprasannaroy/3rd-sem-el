/**
 * rapidOcrEngine.ts — Non-Blocking Web Worker Orchestrator for Pure RapidOCR ONNX
 *
 * Manages a persistent singleton Web Worker (`rapidOcr.worker.ts`) running RapidOCR PP-OCRv4
 * ONNX models (WebGPU -> SIMD WASM) off the main React thread with zero-copy ArrayBuffer transfers
 * and structured live progress streaming. Zero Tesseract or legacy wrapper dependencies.
 */

import { normalizePanelForDb } from "@/core/uploadValidation";
import type {
  OfflineWorkerProgressStage,
  WorkerInboundMessage,
  WorkerOcrPanelInput,
  WorkerOcrPanelOutput,
  WorkerOutboundMessage,
} from "./rapidOcr.worker";

export interface OfflineOcrProgress {
  stage: OfflineWorkerProgressStage;
  panel?: string;
  percent: number;
  message: string;
}

export interface OfflineEngineRunResult {
  engine: "rapidocr_onnx";
  provider: string;
  panels: WorkerOcrPanelOutput[];
  processingTimeMs: number;
}

let workerSingleton: Worker | null = null;
let warmupPromise: Promise<string> | null = null;
let requestCounter = 0;

function supportsOnnxWorker(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap !== "undefined"
  );
}

function getOrCreateWorker(): Worker {
  if (workerSingleton) return workerSingleton;
  workerSingleton = new Worker(new URL("./rapidOcr.worker.ts", import.meta.url));
  return workerSingleton;
}

export function terminateOfflineOcrWorker(): void {
  if (workerSingleton) {
    try {
      workerSingleton.terminate();
    } catch {}
    workerSingleton = null;
  }
  warmupPromise = null;
}

/**
 * Lazily warms up the singleton RapidOCR ONNX worker (safe to call when offline).
 * Never throws; returns false if worker/ONNX is unavailable so caller stays unblocked.
 */
export async function prewarmOfflineOcrWorker(): Promise<boolean> {
  if (!supportsOnnxWorker()) return false;
  if (warmupPromise) {
    try {
      await warmupPromise;
      return true;
    } catch {
      return false;
    }
  }

  warmupPromise = new Promise<string>((resolve, reject) => {
    try {
      const worker = getOrCreateWorker();
      const requestId = `warm-${++requestCounter}`;

      const onMsg = (event: MessageEvent<WorkerOutboundMessage>) => {
        const data = event.data;
        if (!data || data.requestId !== requestId) return;
        if (data.type === "ready") {
          worker.removeEventListener("message", onMsg);
          worker.removeEventListener("error", onErr);
          resolve(data.provider);
        } else if (data.type === "error") {
          worker.removeEventListener("message", onMsg);
          worker.removeEventListener("error", onErr);
          reject(new Error(data.error));
        }
      };

      const onErr = (err: ErrorEvent) => {
        worker.removeEventListener("message", onMsg);
        worker.removeEventListener("error", onErr);
        reject(new Error(err.message || "Worker warmup error"));
      };

      worker.addEventListener("message", onMsg);
      worker.addEventListener("error", onErr);
      const msg: WorkerInboundMessage = { type: "warmup", requestId };
      worker.postMessage(msg);
    } catch (e) {
      reject(e);
    }
  });

  try {
    await warmupPromise;
    return true;
  } catch {
    warmupPromise = null;
    return false;
  }
}

async function dataUrlToBuffer(dataUrl: string): Promise<{ buffer: ArrayBuffer; mimeType: string }> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const buffer = await blob.arrayBuffer();
  return { buffer, mimeType: blob.type || "image/jpeg" };
}

/**
 * Runs pure RapidOCR PP-OCRv4 ONNX inside the dedicated Web Worker with zero main-thread blocking.
 */
export async function runRapidOcrInWorker(
  images: { panel: string; dataUrl: string }[],
  onProgress?: (progress: OfflineOcrProgress) => void
): Promise<OfflineEngineRunResult> {
  if (!supportsOnnxWorker()) {
    throw new Error("Browser lacks Web Worker / OffscreenCanvas / ImageBitmap support");
  }

  onProgress?.({
    stage: "initializing_models",
    percent: 4,
    message: "Initializing local RapidOCR ONNX...",
  });

  const panelInputs: WorkerOcrPanelInput[] = [];
  const transferables: Transferable[] = [];

  for (const img of images) {
    const { buffer, mimeType } = await dataUrlToBuffer(img.dataUrl);
    panelInputs.push({
      panel: img.panel,
      dbPanel: normalizePanelForDb(img.panel),
      buffer,
      mimeType,
    });
    transferables.push(buffer);
  }

  return new Promise<OfflineEngineRunResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = getOrCreateWorker();
    } catch (err) {
      reject(err);
      return;
    }

    const requestId = `ocr-${++requestCounter}-${Date.now()}`;

    const cleanup = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };

    const onMessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const data = event.data;
      if (!data || data.requestId !== requestId) return;

      if (data.type === "progress") {
        onProgress?.({
          stage: data.stage,
          panel: data.panel,
          percent: data.percent,
          message: data.message,
        });
        return;
      }

      if (data.type === "result") {
        cleanup();
        resolve({
          engine: "rapidocr_onnx",
          provider: data.provider,
          panels: data.panels,
          processingTimeMs: data.processingTimeMs,
        });
        return;
      }

      if (data.type === "error") {
        cleanup();
        reject(new Error(data.error));
      }
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      terminateOfflineOcrWorker();
      reject(new Error(err.message || "RapidOCR Web Worker crashed"));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    const payload: WorkerInboundMessage = {
      type: "ocr",
      requestId,
      panels: panelInputs,
    };
    worker.postMessage(payload, transferables);
  });
}
