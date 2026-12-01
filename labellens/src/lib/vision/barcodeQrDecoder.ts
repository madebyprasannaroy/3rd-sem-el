/**
 * barcodeQrDecoder.ts — Browser-Native + Universal JS Optical 1D Barcode & 2D QR Decoder
 *
 * Runs 100% client-side (online or offline PWA) on full-resolution uploaded images
 * BEFORE pre-upload compression:
 *   Layer 1: Native BarcodeDetector API (when available in Chromium/Android) across 0° & 90°
 *   Layer 2: jsQR across full canvas + overlapping corner/center crops for small packet QR codes
 *   Layer 3: @zxing/library MultiFormatReader (TRY_HARDER) across 0° & 90° + high-contrast grayscale luminance
 */

import jsQR from "jsqr";
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from "@zxing/library";
import { parseQrPayload, validateGs1BarcodeChecksum } from "@/core/fieldCanonical";

export interface DecodedQrCode {
  data: string;
  panel: string;
  isUrl: boolean;
  domain?: string;
}

export interface BarcodeQrDecodeSummary {
  barcode: string | null;
  barcodeFormat: string | null;
  barcodePanel: string | null;
  qrCodes: DecodedQrCode[];
}

interface BarcodeCandidate {
  value: string;
  format: string;
  panel: string;
  gs1Valid: boolean;
  priority: number;
}

const MAX_DECODE_EDGE = 2200;

function formatZxingName(fmt: BarcodeFormat): string {
  switch (fmt) {
    case BarcodeFormat.EAN_13:
      return "EAN-13";
    case BarcodeFormat.EAN_8:
      return "EAN-8";
    case BarcodeFormat.UPC_A:
      return "UPC-A";
    case BarcodeFormat.UPC_E:
      return "UPC-E";
    case BarcodeFormat.CODE_128:
      return "CODE-128";
    case BarcodeFormat.QR_CODE:
      return "QR-CODE";
    default:
      return String(fmt);
  }
}

function buildLuminanceBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  contrast = 1.35
): Uint8ClampedArray {
  const lum = new Uint8ClampedArray(width * height);
  for (let p = 0, i = 0; p < lum.length; p++, i += 4) {
    const raw = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    const boosted = (raw - 128) * contrast + 128;
    lum[p] = boosted < 0 ? 0 : boosted > 255 ? 255 : boosted;
  }
  return lum;
}

function createZxingReader(): MultiFormatReader {
  const reader = new MultiFormatReader();
  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHintType.TRY_HARDER, true);
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128,
    BarcodeFormat.QR_CODE,
  ]);
  reader.setHints(hints);
  return reader;
}

export function decodeWithZxingFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { text: string; format: string; isQr: boolean } | null {
  const reader = createZxingReader();
  const contrasts = [1.0, 1.45];

  for (const contrast of contrasts) {
    const luminances = buildLuminanceBuffer(rgba, width, height, contrast);
    const source = new RGBLuminanceSource(luminances, width, height);

    for (const binarizer of [new HybridBinarizer(source), new GlobalHistogramBinarizer(source)]) {
      try {
        const result = reader.decode(new BinaryBitmap(binarizer));
        const text = result.getText()?.trim();
        if (text) {
          const fmt = result.getBarcodeFormat();
          return {
            text,
            format: formatZxingName(fmt),
            isQr: fmt === BarcodeFormat.QR_CODE,
          };
        }
      } catch {
        // Not found with this binarizer/contrast pass
      } finally {
        reader.reset();
      }
    }
  }
  return null;
}

export function decodeQrWithJsQr(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): string | null {
  try {
    const hit = jsQR(rgba, width, height, { inversionAttempts: "attemptBoth" });
    if (hit?.data?.trim()) {
      return hit.data.trim();
    }
  } catch {
    // Ignore decode errors
  }
  return null;
}

function renderRotatedCanvas(
  img: HTMLImageElement,
  rotationDeg: 0 | 90
): HTMLCanvasElement | null {
  const origW = Math.max(1, img.naturalWidth || img.width);
  const origH = Math.max(1, img.naturalHeight || img.height);
  const longEdge = Math.max(origW, origH);
  const scale = longEdge > MAX_DECODE_EDGE ? MAX_DECODE_EDGE / longEdge : 1;

  const w = Math.max(1, Math.round(origW * scale));
  const h = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = rotationDeg === 90 ? h : w;
  canvas.height = rotationDeg === 90 ? w : h;

  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  if (rotationDeg === 90) ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
  return canvas;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image for barcode/QR decoding"));
    };
    img.src = url;
  });
}

function evaluateBarcodeCandidate(
  rawValue: string,
  format: string,
  panel: string
): BarcodeCandidate | null {
  const cleaned = rawValue.trim();
  if (!cleaned) return null;

  const gs1 = validateGs1BarcodeChecksum(cleaned);
  if (gs1.format) {
    return {
      value: gs1.digits,
      format: gs1.format,
      panel,
      gs1Valid: gs1.valid,
      priority: gs1.valid ? (gs1.format === "EAN-13" ? 100 : 90) : 20,
    };
  }

  return {
    value: cleaned,
    format,
    panel,
    gs1Valid: false,
    priority: 10,
  };
}

async function detectWithNativeBarcodeDetector(
  canvas: HTMLCanvasElement
): Promise<Array<{ rawValue: string; format: string }>> {
  const Detector = (globalThis as any).BarcodeDetector;
  if (typeof Detector !== "function") return [];
  try {
    const detector = new Detector({
      formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "qr_code"],
    });
    const hits = await detector.detect(canvas);
    return Array.isArray(hits)
      ? hits
          .filter((h: any) => typeof h?.rawValue === "string" && h.rawValue.trim())
          .map((h: any) => ({
            rawValue: String(h.rawValue).trim(),
            format: String(h.format || "unknown").toUpperCase(),
          }))
      : [];
  } catch {
    return [];
  }
}

/**
 * Decodes 1D GS1/UPC/Code128 barcodes and 2D QR codes from original uploaded File objects.
 */
export async function decodeBarcodesAndQRsFromFiles(
  entries: Array<{ panel: string; file: File }>
): Promise<BarcodeQrDecodeSummary> {
  if (typeof document === "undefined" || entries.length === 0) {
    return { barcode: null, barcodeFormat: null, barcodePanel: null, qrCodes: [] };
  }

  const barcodeCandidates: BarcodeCandidate[] = [];
  const qrMap = new Map<string, DecodedQrCode>();

  const recordQr = (rawData: string, panel: string) => {
    const parsed = parseQrPayload(rawData);
    if (!parsed.data || qrMap.has(parsed.data)) return;
    qrMap.set(parsed.data, { ...parsed, panel });
  };

  for (const entry of entries) {
    let img: HTMLImageElement;
    try {
      img = await loadImageElement(entry.file);
    } catch {
      continue;
    }

    const rotations: Array<0 | 90> = [0, 90];
    for (const rot of rotations) {
      const canvas = renderRotatedCanvas(img, rot);
      if (!canvas) continue;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) continue;

      // Layer 1: Native BarcodeDetector
      const nativeHits = await detectWithNativeBarcodeDetector(canvas);
      for (const hit of nativeHits) {
        if (hit.format.includes("QR")) {
          recordQr(hit.rawValue, entry.panel);
        } else {
          const cand = evaluateBarcodeCandidate(hit.rawValue, hit.format, entry.panel);
          if (cand) barcodeCandidates.push(cand);
        }
      }

      // Layer 2: jsQR across full frame + 5 zoomed crops (4 overlapping quadrants + center) on 0° pass
      const fullData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const fullQr = decodeQrWithJsQr(fullData.data, canvas.width, canvas.height);
      if (fullQr) recordQr(fullQr, entry.panel);

      if (rot === 0) {
        const cw = canvas.width;
        const ch = canvas.height;
        const cropW = Math.max(120, Math.round(cw * 0.6));
        const cropH = Math.max(120, Math.round(ch * 0.6));
        const cropRects: Array<[number, number, number, number]> = [
          [0, 0, Math.min(cw, cropW), Math.min(ch, cropH)],
          [Math.max(0, cw - cropW), 0, Math.min(cw, cropW), Math.min(ch, cropH)],
          [0, Math.max(0, ch - cropH), Math.min(cw, cropW), Math.min(ch, cropH)],
          [Math.max(0, cw - cropW), Math.max(0, ch - cropH), Math.min(cw, cropW), Math.min(ch, cropH)],
          [
            Math.max(0, Math.round((cw - cropW) / 2)),
            Math.max(0, Math.round((ch - cropH) / 2)),
            Math.min(cw, cropW),
            Math.min(ch, cropH),
          ],
        ];
        for (const [sx, sy, sw, sh] of cropRects) {
          if (sw <= 0 || sh <= 0) continue;
          const cropData = ctx.getImageData(sx, sy, sw, sh);
          const cropQr = decodeQrWithJsQr(cropData.data, sw, sh);
          if (cropQr) recordQr(cropQr, entry.panel);
        }
      }

      // Layer 3: @zxing/library MultiFormatReader on full image + center horizontal/vertical bands
      const zxingFull = decodeWithZxingFromRgba(fullData.data, canvas.width, canvas.height);
      if (zxingFull) {
        if (zxingFull.isQr) {
          recordQr(zxingFull.text, entry.panel);
        } else {
          const cand = evaluateBarcodeCandidate(zxingFull.text, zxingFull.format, entry.panel);
          if (cand) barcodeCandidates.push(cand);
        }
      }

      // If no valid GS1 barcode yet, also scan middle/lower horizontal strip (where 1D barcodes usually sit)
      if (!barcodeCandidates.some((c) => c.gs1Valid && c.panel === entry.panel)) {
        const stripY = Math.round(canvas.height * 0.25);
        const stripH = Math.max(80, Math.round(canvas.height * 0.55));
        if (stripY + stripH <= canvas.height) {
          const stripData = ctx.getImageData(0, stripY, canvas.width, stripH);
          const zxingStrip = decodeWithZxingFromRgba(stripData.data, canvas.width, stripH);
          if (zxingStrip && !zxingStrip.isQr) {
            const cand = evaluateBarcodeCandidate(zxingStrip.text, zxingStrip.format, entry.panel);
            if (cand) barcodeCandidates.push(cand);
          }
        }
      }
    }
  }

  barcodeCandidates.sort((a, b) => b.priority - a.priority);
  const winner = barcodeCandidates[0] || null;

  return {
    barcode: winner?.value || null,
    barcodeFormat: winner?.format || null,
    barcodePanel: winner?.panel || null,
    qrCodes: Array.from(qrMap.values()),
  };
}
