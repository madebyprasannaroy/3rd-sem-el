/**
 * rapidOcrCore.ts — Pure RapidOCR ONNX 3-Stage Inference & 2-Pass Universal CV Recovery
 *
 * Pipeline:
 *   Stage 1 (det): ch_PP-OCRv4_det_infer.onnx (DBNet++ scene-text detection)
 *   Stage 2 (cls): ch_ppocr_mobile_v2.0_cls_infer.onnx (0°/180° orientation classifier)
 *   Stage 3 (rec): en_PP-OCRv4_rec_infer.onnx (English/alphanumeric CTC recognition)
 *
 * Pass 1: Full-panel detection (max edge 1600px, thresh=0.25, boxThresh=0.45, unclipRatio=1.8).
 * Pass 2:
 *   - Case A: Anchor-guided Dot-Matrix Morphological Bridging on horizontal statutory stamp ROIs
 *             (2.5x upscale + 2nd-98th percentile stretch + 3x3 min-filter erosion + low-thresh det
 *             + direct rec fallback on missing anchor right/below strips).
 *   - Case B: Dual-orientation (270° & 90°) left/right 38% margin recovery when statutory fields
 *             remain missing on declaration/nutrition/full_pack panels.
 *
 * Zero DOM assumptions: accepts any ImageRasterAdapter (OffscreenCanvas in Web Worker,
 * or Sharp in headless Node verification/tests).
 */

import type * as OrtTypes from "onnxruntime-web";
import {
  decodeCtcPredictions,
  enhanceContrastInPlace,
  enhanceDotMatrixInPlace,
  extractDbNetBoxes,
  findHorizontalInkBounds,
  type OrientedBox,
} from "./rapidOcrPostProcess";
import {
  buildPanelSpatialRecord,
  detectNutritionTableBox,
  extractFieldsFromSpatialOcr,
  isValidBatchCode,
  type SpatialBBox,
} from "./rapidFieldParser";

export interface RasterBuffer {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface CropRequest {
  /** Crop region in original image coordinates */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Center X / Y in original image coordinates */
  cx: number;
  cy: number;
  /** Oriented width & height when deskewing */
  obbW: number;
  obbH: number;
  /** Rotation in radians applied to rectify text horizontally */
  rectifyAngleRad: number;
  /** Additional 90/180/270 rotation on top of crop */
  extraRotateDeg: 0 | 90 | 180 | 270;
  /** Target fixed height (48 for PP-OCRv4 rec) */
  targetHeight: number;
  /** Optional contrast/enhancement mode */
  contrastMode?: "none" | "gentle" | "inkjet" | "dot_matrix";
}

export interface ImageRasterAdapter {
  origWidth: number;
  origHeight: number;
  /** Render full original image scaled into a target det buffer (multiples of 32) */
  renderScaledDet(detW: number, detH: number, contrastMode?: "gentle" | "inkjet"): Promise<RasterBuffer>;
  /** Render an arbitrary sub-region of the original image into targetW x targetH */
  renderSubRegion?(
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number,
    targetW: number,
    targetH: number
  ): Promise<RasterBuffer>;
  /** Render a rotated cropped sub-region of the original image for margin det pass */
  renderMarginRotated(
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number,
    targetDetW: number,
    targetDetH: number,
    rotateDeg: 90 | 270
  ): Promise<RasterBuffer>;
  /** Crop & rectify a detected line box to exact proportional width at targetHeight */
  renderRecCrop(req: CropRequest): Promise<{
    rgba: Uint8ClampedArray;
    contentWidth: number;
    tensorWidth: number;
    height: number;
  }>;
}

export interface DetectedSpatialLine {
  text: string;
  confidence: number;
  bbox: SpatialBBox;
  isRotatedStrip?: boolean;
  fromDotMatrixPass?: boolean;
}

const REC_HEIGHT = 48;
const CLS_WIDTH = 192;
const CLS_HEIGHT = 48;
const DET_MEAN = [0.485, 0.456, 0.406] as const;
const DET_STD = [0.229, 0.224, 0.225] as const;

const STATUTORY_ANCHOR_REGEX =
  /\b(?:M\.?R\.?P\.?|MAX(?:IMUM)?\s+RETAIL\s+PRICE|BATCH(?:\s*NO\.?)?|B\.?\s*NO\.?|LOT(?:\s*NO\.?)?|PACKED(?:\s*ON)?|PKD|MFD|MFG|USE\s*BY|EXP(?:IRY)?|BEST\s*BEFORE|U\.?S\.?P\.?|UNIT\s+SALE\s+PRICE)\b/i;

export function computeDetDims(origW: number, origH: number, maxLongEdge = 1600): { detW: number; detH: number } {
  const longEdge = Math.max(origW, origH, 1);
  // Downscale oversized images to maxLongEdge; only upscale very small images (< 960px)
  const scale =
    longEdge > maxLongEdge
      ? maxLongEdge / longEdge
      : longEdge < 960
        ? Math.min(1.5, 960 / longEdge)
        : 1;
  const scaledW = origW * scale;
  const scaledH = origH * scale;
  const detW = Math.max(32, Math.round(scaledW / 32) * 32);
  const detH = Math.max(32, Math.round(scaledH / 32) * 32);
  return { detW, detH };
}

function buildDetTensorData(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const hw = width * height;
  const data = new Float32Array(3 * hw);
  for (let i = 0; i < hw; i++) {
    const p = i * 4;
    const r = rgba[p] / 255;
    const g = rgba[p + 1] / 255;
    const b = rgba[p + 2] / 255;
    // RapidOCR / PaddleOCR DBNet: BGR order + ImageNet normalization
    data[i] = (b - DET_MEAN[0]) / DET_STD[0];
    data[hw + i] = (g - DET_MEAN[1]) / DET_STD[1];
    data[2 * hw + i] = (r - DET_MEAN[2]) / DET_STD[2];
  }
  return data;
}

function buildRecTensorData(
  rgba: Uint8ClampedArray,
  contentWidth: number,
  tensorWidth: number,
  height: number
): Float32Array {
  const hw = height * tensorWidth;
  const data = new Float32Array(3 * hw);
  const maxX = Math.min(contentWidth, tensorWidth);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * tensorWidth;
    for (let x = 0; x < maxX; x++) {
      const p = (y * contentWidth + x) * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const idx = rowOffset + x;
      // BGR normalized to [-1, 1] via (px/255 - 0.5) / 0.5
      data[idx] = (b / 255 - 0.5) / 0.5;
      data[hw + idx] = (g / 255 - 0.5) / 0.5;
      data[2 * hw + idx] = (r / 255 - 0.5) / 0.5;
    }
  }
  return data;
}

function buildClsTensorData(
  rgba: Uint8ClampedArray,
  contentWidth: number,
  height: number
): Float32Array {
  const hw = CLS_HEIGHT * CLS_WIDTH;
  const data = new Float32Array(3 * hw);
  const targetW = Math.min(CLS_WIDTH, Math.max(1, contentWidth));

  for (let y = 0; y < CLS_HEIGHT; y++) {
    const srcY = Math.min(height - 1, Math.floor((y / CLS_HEIGHT) * height));
    const rowOffset = y * CLS_WIDTH;
    for (let x = 0; x < targetW; x++) {
      const srcX =
        contentWidth > CLS_WIDTH
          ? Math.min(contentWidth - 1, Math.floor((x / CLS_WIDTH) * contentWidth))
          : x;
      const p = (srcY * contentWidth + srcX) * 4;
      const idx = rowOffset + x;
      data[idx] = (rgba[p + 2] / 255 - 0.5) / 0.5;
      data[hw + idx] = (rgba[p + 1] / 255 - 0.5) / 0.5;
      data[2 * hw + idx] = (rgba[p] / 255 - 0.5) / 0.5;
    }
  }
  return data;
}

function rotateRgba180InPlace(rgba: Uint8ClampedArray, width: number, height: number): void {
  const total = width * height;
  const half = total >> 1;
  for (let i = 0; i < half; i++) {
    const j = total - 1 - i;
    const pi = i * 4;
    const pj = j * 4;
    for (let c = 0; c < 4; c++) {
      const tmp = rgba[pi + c];
      rgba[pi + c] = rgba[pj + c];
      rgba[pj + c] = tmp;
    }
  }
}

/**
 * Resizes a sub-rectangle [sx0..sx1, sy0..sy1] from an RGBA buffer to targetH=48
 * with bilinear interpolation and proportional width padded to a multiple of 8.
 */
function resizeRgbaSubRectToRec48(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number
): { rgba: Uint8ClampedArray; contentWidth: number; tensorWidth: number; height: number } | null {
  const x0 = Math.max(0, Math.floor(sx0));
  const y0 = Math.max(0, Math.floor(sy0));
  const x1 = Math.min(srcW, Math.ceil(sx1));
  const y1 = Math.min(srcH, Math.ceil(sy1));
  const cropW = x1 - x0;
  const cropH = y1 - y0;
  if (cropW < 4 || cropH < 4) return null;

  const contentWidth = Math.min(960, Math.max(16, Math.round((cropW / cropH) * REC_HEIGHT)));
  const tensorWidth = Math.max(48, Math.ceil(contentWidth / 8) * 8);
  const out = new Uint8ClampedArray(contentWidth * REC_HEIGHT * 4);

  for (let y = 0; y < REC_HEIGHT; y++) {
    const fy = y0 + ((y + 0.5) / REC_HEIGHT) * cropH - 0.5;
    const iy0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
    const iy1 = Math.max(0, Math.min(srcH - 1, iy0 + 1));
    const wy = Math.max(0, fy - iy0);

    for (let x = 0; x < contentWidth; x++) {
      const fx = x0 + ((x + 0.5) / contentWidth) * cropW - 0.5;
      const ix0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
      const ix1 = Math.max(0, Math.min(srcW - 1, ix0 + 1));
      const wx = Math.max(0, fx - ix0);

      const p00 = (iy0 * srcW + ix0) * 4;
      const p10 = (iy0 * srcW + ix1) * 4;
      const p01 = (iy1 * srcW + ix0) * 4;
      const p11 = (iy1 * srcW + ix1) * 4;

      const outIdx = (y * contentWidth + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = srcRgba[p00 + c] * (1 - wx) + srcRgba[p10 + c] * wx;
        const bot = srcRgba[p01 + c] * (1 - wx) + srcRgba[p11 + c] * wx;
        out[outIdx + c] = Math.round(top * (1 - wy) + bot * wy);
      }
      out[outIdx + 3] = 255;
    }
  }

  return { rgba: out, contentWidth, tensorWidth, height: REC_HEIGHT };
}

function scoreOrientationCandidate(text: string, confidence: number): number {
  if (!text) return -1;
  const alnum = (text.match(/[A-Za-z0-9]/g) || []).length;
  const weird = (text.match(/[^\w\s.,:/\-₹&()%+◊]/g) || []).length;
  const keywordHit =
    /(?:mrp|rs|usp|batch|b\.?no|lot|pkd|mfd|mfg|use\s*by|exp|best|fssai|lic|net|wt|incl|taxes|n[1-9]|202\d|\/\d{2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})/i.test(
      text
    )
      ? 0.14
      : 0;
  return confidence + Math.min(0.15, alnum * 0.015) - weird * 0.06 + keywordHit;
}

function hasAllKeyStatutorySignals(
  panel: string,
  origWidth: number,
  origHeight: number,
  lines: DetectedSpatialLine[]
): boolean {
  if (lines.length === 0) return false;
  const avgConf =
    (lines.reduce((acc, l) => acc + l.confidence, 0) / Math.max(1, lines.length)) * 100;
  const rec = buildPanelSpatialRecord(panel, origWidth, origHeight, lines);
  const parsed = extractFieldsFromSpatialOcr("", avgConf, { panelRecords: [rec] });
  const byKey = new Map(parsed.fields.map((f) => [f.key, f.value]));

  return Boolean(
    byKey.get("mrp") &&
      byKey.get("batch_number") &&
      byKey.get("date_of_manufacture") &&
      byKey.get("best_before")
  );
}

function mapRotatedMarginBox(
  sb: OrientedBox,
  strip: { cropX: number; cropY: number; cropW: number; cropH: number },
  rotateDeg: 90 | 270,
  origWidth: number,
  origHeight: number
): SpatialBBox {
  const clampX = (v: number) => Math.max(0, Math.min(origWidth, Math.round(v)));
  const clampY = (v: number) => Math.max(0, Math.min(origHeight, Math.round(v)));

  if (rotateDeg === 270) {
    const x0 = clampX(strip.cropX + (strip.cropW - sb.y1));
    const x1 = clampX(strip.cropX + (strip.cropW - sb.y0));
    const y0 = clampY(strip.cropY + sb.x0);
    const y1 = clampY(strip.cropY + sb.x1);
    return {
      x0: Math.min(x0, x1),
      y0: Math.min(y0, y1),
      x1: Math.max(x0, x1),
      y1: Math.max(y0, y1),
    };
  }

  const x0 = clampX(strip.cropX + sb.y0);
  const x1 = clampX(strip.cropX + sb.y1);
  const y0 = clampY(strip.cropY + (strip.cropH - sb.x1));
  const y1 = clampY(strip.cropY + (strip.cropH - sb.x0));
  return {
    x0: Math.min(x0, x1),
    y0: Math.min(y0, y1),
    x1: Math.max(x0, x1),
    y1: Math.max(y0, y1),
  };
}

function boxesOverlapStrongly(a: SpatialBBox, b: SpatialBBox): boolean {
  const ix0 = Math.max(a.x0, b.x0);
  const iy0 = Math.max(a.y0, b.y0);
  const ix1 = Math.min(a.x1, b.x1);
  const iy1 = Math.min(a.y1, b.y1);
  if (ix1 <= ix0 || iy1 <= iy0) return false;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const minArea = Math.max(
    1,
    Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0))
  );
  return inter / minArea > 0.55;
}

function anchorAlreadyHasRightOrInlineValue(
  anchor: DetectedSpatialLine,
  allLines: DetectedSpatialLine[]
): boolean {
  const t = anchor.text;
  const isMrp = /\b(?:M\.?R\.?P\.?|MAX(?:IMUM)?\s+RETAIL\s+PRICE)\b/i.test(t);
  const isBatch = /\b(?:BATCH(?:\s*NO\.?)?|B\.?\s*NO\.?|LOT(?:\s*NO\.?)?)\b/i.test(t);
  const isDate = /\b(?:PACKED(?:\s*ON)?|PKD|MFD|MFG|USE\s*BY|EXP(?:IRY)?|BEST\s*BEFORE)\b/i.test(t);
  const isUsp = /\b(?:U\.?S\.?P\.?|UNIT\s+SALE\s+PRICE)\b/i.test(t);

  const anchorH = Math.max(10, anchor.bbox.y1 - anchor.bbox.y0);
  const anchorCy = (anchor.bbox.y0 + anchor.bbox.y1) * 0.5;

  const checkTextMatch = (candidate: string): boolean => {
    if (isMrp) return /\d+(?:\.\d{1,2})?/.test(candidate);
    if (isDate) return /\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}|\b[0-3]\d[01]\d[2-3]\d\b/.test(candidate);
    if (isBatch) {
      const stripped = candidate.replace(
        /^.*?\b(?:BATCH(?:\s*NO\.?)?|B\.?\s*NO\.?|LOT(?:\s*NO\.?)?)[.:\s]*/i,
        ""
      );
      return isValidBatchCode(stripped);
    }
    if (isUsp) return /\d+(?:\.\d+)?/.test(candidate);
    return false;
  };

  // Check inline suffix after anchor label (only skip dot-matrix recovery if high confidence)
  const afterAnchor = t.replace(STATUTORY_ANCHOR_REGEX, "").trim();
  if (afterAnchor && anchor.confidence >= 0.85 && checkTextMatch(afterAnchor)) return true;

  // Check right-adjacent detected boxes on the same row
  for (const other of allLines) {
    if (other === anchor || other.confidence < 0.85) continue;
    const otherCy = (other.bbox.y0 + other.bbox.y1) * 0.5;
    if (Math.abs(otherCy - anchorCy) > anchorH * 0.85) continue;
    if (other.bbox.x0 < anchor.bbox.x1 - 12) continue;
    if (checkTextMatch(other.text)) return true;
  }

  return false;
}

/**
 * Clusters statutory anchor lines vertically so separate statutory blocks
 * on large packaging panels get tight individual ROIs rather than one giant box.
 */
function clusterStatutoryAnchors(
  anchors: DetectedSpatialLine[],
  origHeight: number
): DetectedSpatialLine[][] {
  if (anchors.length === 0) return [];
  const sorted = [...anchors].sort((a, b) => a.bbox.y0 - b.bbox.y0);
  const clusters: DetectedSpatialLine[][] = [[sorted[0]]];
  const maxGap = Math.max(120, origHeight * 0.35);

  for (let i = 1; i < sorted.length; i++) {
    const prevCluster = clusters[clusters.length - 1];
    const prevMaxY = Math.max(...prevCluster.map((l) => l.bbox.y1));
    if (sorted[i].bbox.y0 - prevMaxY > maxGap) {
      clusters.push([sorted[i]]);
    } else {
      prevCluster.push(sorted[i]);
    }
  }
  return clusters;
}

export async function runRapidOcrOnRaster(params: {
  ort: typeof OrtTypes;
  detSession: OrtTypes.InferenceSession;
  clsSession?: OrtTypes.InferenceSession | null;
  recSession: OrtTypes.InferenceSession;
  charTable: string[];
  adapter: ImageRasterAdapter;
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  onBoxProgress?: (fraction: number) => void;
}): Promise<{ lines: DetectedSpatialLine[]; rawText: string; avgConfidence: number }> {
  const {
    ort,
    detSession,
    clsSession,
    recSession,
    charTable,
    adapter,
    panel,
    dbPanel,
    onBoxProgress,
  } = params;
  const { origWidth, origHeight } = adapter;

  async function runDet(
    rgba: Uint8ClampedArray,
    detW: number,
    detH: number,
    refW: number,
    refH: number,
    thresh = 0.25,
    boxThresh = 0.45,
    unclipRatio = 1.8,
    splitTallHorizontalRows = false
  ): Promise<OrientedBox[]> {
    const detInputData = buildDetTensorData(rgba, detW, detH);
    const inTensor = new ort.Tensor("float32", detInputData, [1, 3, detH, detW]);
    let detOut: OrtTypes.InferenceSession.OnnxValueMapType | null = null;
    try {
      detOut = await detSession.run({ [detSession.inputNames[0]]: inTensor });
      const outTensor = detOut[detSession.outputNames[0]];
      const probData = outTensor.data as Float32Array;
      const outH = Number(outTensor.dims[2] ?? detH);
      const outW = Number(outTensor.dims[3] ?? detW);
      return extractDbNetBoxes(probData, outW, outH, refW, refH, {
        thresh,
        boxThresh,
        unclipRatio,
        splitTallHorizontalRows,
      });
    } finally {
      try {
        inTensor.dispose();
      } catch {}
      if (detOut) {
        for (const k of Object.keys(detOut)) {
          try {
            detOut[k]?.dispose();
          } catch {}
        }
      }
    }
  }

  async function shouldFlip180(
    rgba: Uint8ClampedArray,
    contentWidth: number,
    height: number
  ): Promise<boolean> {
    if (!clsSession) return false;
    const clsData = buildClsTensorData(rgba, contentWidth, height);
    const inTensor = new ort.Tensor("float32", clsData, [1, 3, CLS_HEIGHT, CLS_WIDTH]);
    let clsOut: OrtTypes.InferenceSession.OnnxValueMapType | null = null;
    try {
      clsOut = await clsSession.run({ [clsSession.inputNames[0]]: inTensor });
      const outTensor = clsOut[clsSession.outputNames[0]];
      const probs = outTensor.data as Float32Array;
      const p180 = probs[1] ?? 0;
      const p0 = probs[0] ?? 1;
      return p180 > 0.85 && p180 > p0;
    } finally {
      try {
        inTensor.dispose();
      } catch {}
      if (clsOut) {
        for (const k of Object.keys(clsOut)) {
          try {
            clsOut[k]?.dispose();
          } catch {}
        }
      }
    }
  }

  async function runRecFromBuffer(rendered: {
    rgba: Uint8ClampedArray;
    contentWidth: number;
    tensorWidth: number;
    height: number;
  }, applyCls = true): Promise<{ text: string; confidence: number }> {
    if (applyCls && (await shouldFlip180(rendered.rgba, rendered.contentWidth, rendered.height))) {
      rotateRgba180InPlace(rendered.rgba, rendered.contentWidth, rendered.height);
    }

    const recData = buildRecTensorData(
      rendered.rgba,
      rendered.contentWidth,
      rendered.tensorWidth,
      rendered.height
    );
    const inTensor = new ort.Tensor("float32", recData, [1, 3, rendered.height, rendered.tensorWidth]);
    let recOut: OrtTypes.InferenceSession.OnnxValueMapType | null = null;
    try {
      recOut = await recSession.run({ [recSession.inputNames[0]]: inTensor });
      const outTensor = recOut[recSession.outputNames[0]];
      const dims = outTensor.dims;
      const seqLen = Number(dims[1] ?? 0);
      const numClasses = Number(dims[2] ?? charTable.length);
      return decodeCtcPredictions(outTensor.data as Float32Array, seqLen, numClasses, charTable);
    } finally {
      try {
        inTensor.dispose();
      } catch {}
      if (recOut) {
        for (const k of Object.keys(recOut)) {
          try {
            recOut[k]?.dispose();
          } catch {}
        }
      }
    }
  }

  async function runRecOnCrop(
    req: CropRequest,
    applyCls = true
  ): Promise<{ text: string; confidence: number }> {
    const rendered = await adapter.renderRecCrop(req);
    return runRecFromBuffer(rendered, applyCls);
  }

  function upsertLine(candidate: DetectedSpatialLine) {
    if (!candidate.text) return;
    const existingIdx = lines.findIndex((existing) =>
      boxesOverlapStrongly(existing.bbox, candidate.bbox)
    );
    if (existingIdx < 0) {
      lines.push(candidate);
      return;
    }
    const existing = lines[existingIdx];
    const candScore = scoreOrientationCandidate(candidate.text, candidate.confidence);
    const existScore = scoreOrientationCandidate(existing.text, existing.confidence);
    if (candScore > existScore + 0.04) {
      lines[existingIdx] = candidate;
    }
  }

  // ─── Pass 1: Full-Panel Scene-Text Detection & Recognition (1600px max edge) ───
  const { detW, detH } = computeDetDims(origWidth, origHeight, 1600);
  const scaledDet = await adapter.renderScaledDet(detW, detH, "gentle");
  const boxes = await runDet(
    scaledDet.rgba,
    scaledDet.width,
    scaledDet.height,
    origWidth,
    origHeight,
    0.25,
    0.45,
    1.8
  );

  const lines: DetectedSpatialLine[] = [];
  const totalBoxes = Math.max(1, boxes.length);

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (onBoxProgress && i % 6 === 0) {
      onBoxProgress((i / totalBoxes) * 0.68);
    }

    if (b.isVerticalStrip) {
      const r90 = await runRecOnCrop(
        {
          x0: b.x0,
          y0: b.y0,
          x1: b.x1,
          y1: b.y1,
          cx: b.cx,
          cy: b.cy,
          obbW: b.x1 - b.x0,
          obbH: b.y1 - b.y0,
          rectifyAngleRad: 0,
          extraRotateDeg: 90,
          targetHeight: REC_HEIGHT,
          contrastMode: "gentle",
        },
        false
      );
      const r270 = await runRecOnCrop(
        {
          x0: b.x0,
          y0: b.y0,
          x1: b.x1,
          y1: b.y1,
          cx: b.cx,
          cy: b.cy,
          obbW: b.x1 - b.x0,
          obbH: b.y1 - b.y0,
          rectifyAngleRad: 0,
          extraRotateDeg: 270,
          targetHeight: REC_HEIGHT,
          contrastMode: "gentle",
        },
        false
      );

      const best =
        scoreOrientationCandidate(r270.text, r270.confidence) >
        scoreOrientationCandidate(r90.text, r90.confidence)
          ? r270
          : r90;

      if (best.text) {
        lines.push({
          text: best.text,
          confidence: best.confidence,
          bbox: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 },
          isRotatedStrip: true,
        });
      }
      continue;
    }

    const res = await runRecOnCrop(
      {
        x0: b.x0,
        y0: b.y0,
        x1: b.x1,
        y1: b.y1,
        cx: b.cx,
        cy: b.cy,
        obbW: b.obbW,
        obbH: b.obbH,
        rectifyAngleRad: -b.angleRad,
        extraRotateDeg: 0,
        targetHeight: REC_HEIGHT,
        contrastMode: "gentle",
      },
      true
    );

    if (res.text) {
      lines.push({
        text: res.text,
        confidence: res.confidence,
        bbox: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 },
      });
    }
  }

  // ─── Pass 2 (Case A): Universal Anchor-Guided Dot-Matrix Inkjet Recovery ───
  const isStatutoryCandidatePanel =
    dbPanel === "declaration" || dbPanel === "nutrition" || panel === "full_pack";

  if (isStatutoryCandidatePanel && adapter.renderSubRegion) {
    const anchorLines = lines.filter(
      (l) => !l.isRotatedStrip && STATUTORY_ANCHOR_REGEX.test(l.text)
    );
    const missingValueAnchors = anchorLines.filter(
      (a) => !anchorAlreadyHasRightOrInlineValue(a, lines)
    );

    if (missingValueAnchors.length > 0) {
      if (onBoxProgress) onBoxProgress(0.74);

      const anchorClusters = clusterStatutoryAnchors(missingValueAnchors, origHeight);
      const pass1Rec = buildPanelSpatialRecord(panel, origWidth, origHeight, lines);
      const nutBox = detectNutritionTableBox(pass1Rec);

      const clampRightEdge = (proposedX1: number, startX: number): number => {
        let limit = Math.min(origWidth, proposedX1);
        if (nutBox && nutBox.x0 > startX + 24) {
          limit = Math.min(limit, Math.max(startX + 24, nutBox.x0 - 8));
        }
        return limit;
      };

      for (const cluster of anchorClusters) {
        const avgH =
          cluster.reduce((acc, a) => acc + Math.max(12, a.bbox.y1 - a.bbox.y0), 0) /
          cluster.length;
        const minX1 = Math.min(...cluster.map((a) => a.bbox.x1));
        const maxRightReach = Math.max(
          ...cluster.map((a) => {
            const w = Math.max(24, a.bbox.x1 - a.bbox.x0);
            return a.bbox.x1 + Math.max(3.0 * w, origWidth * 0.35);
          }),
          minX1 + origWidth * 0.42
        );

        const roiX0 = Math.max(0, Math.floor(minX1 - 4));
        const roiX1 = Math.ceil(clampRightEdge(maxRightReach, roiX0));
        const roiY0 = Math.max(0, Math.floor(Math.min(...cluster.map((a) => a.bbox.y0)) - 0.4 * avgH));
        const roiY1 = Math.min(origHeight, Math.ceil(Math.max(...cluster.map((a) => a.bbox.y1)) + 0.8 * avgH));
        const roiW = roiX1 - roiX0;
        const roiH = roiY1 - roiY0;

        if (roiW >= 24 && roiH >= 14) {
          // 2.5x upscale rounded to multiples of 32 for crisp DBNet++ detection
          const scale = 2.5;
          const upW = Math.min(1600, Math.max(64, Math.round((roiW * scale) / 32) * 32));
          const upH = Math.min(1600, Math.max(64, Math.round((roiH * scale) / 32) * 32));

          const roiBuf = await adapter.renderSubRegion(roiX0, roiY0, roiW, roiH, upW, upH);
          enhanceDotMatrixInPlace(roiBuf.rgba, roiBuf.width, roiBuf.height);

          const roiBoxes = await runDet(
            roiBuf.rgba,
            roiBuf.width,
            roiBuf.height,
            roiW,
            roiH,
            0.14,
            0.18,
            1.7,
            true
          );

          for (const rb of roiBoxes) {
            const sx0 = (rb.x0 / roiW) * roiBuf.width;
            const sy0 = (rb.y0 / roiH) * roiBuf.height;
            const sx1 = (rb.x1 / roiW) * roiBuf.width;
            const sy1 = (rb.y1 / roiH) * roiBuf.height;
            const recCrop = resizeRgbaSubRectToRec48(
              roiBuf.rgba,
              roiBuf.width,
              roiBuf.height,
              sx0,
              sy0,
              sx1,
              sy1
            );
            if (!recCrop) continue;

            const recRes = await runRecFromBuffer(recCrop, true);
            if (!recRes.text || recRes.confidence < 0.5) continue;

            upsertLine({
              text: recRes.text,
              confidence: recRes.confidence,
              bbox: {
                x0: Math.max(0, Math.round(roiX0 + rb.x0)),
                y0: Math.max(0, Math.round(roiY0 + rb.y0)),
                x1: Math.min(origWidth, Math.round(roiX0 + rb.x1)),
                y1: Math.min(origHeight, Math.round(roiY0 + rb.y1)),
              },
              fromDotMatrixPass: true,
            });
          }
        }
      }

      // Direct `rec` (bypassing `det`) on any anchor that STILL lacks an adjacent value
      const stillMissing = missingValueAnchors.filter(
        (a) => !anchorAlreadyHasRightOrInlineValue(a, lines)
      );

      for (const anchor of stillMissing) {
        const aw = Math.max(20, anchor.bbox.x1 - anchor.bbox.x0);
        const ah = Math.max(12, anchor.bbox.y1 - anchor.bbox.y0);

        const rightStartX = Math.max(0, Math.floor(anchor.bbox.x1 - 2));
        const stripDefs: Array<{ x0: number; y0: number; x1: number; y1: number }> = [
          // Right strip (never crosses into Nutrition Table to the right)
          {
            x0: rightStartX,
            y0: Math.max(0, Math.floor(anchor.bbox.y0 - 0.28 * ah)),
            x1: Math.ceil(
              clampRightEdge(anchor.bbox.x1 + Math.max(3.2 * aw, origWidth * 0.32), rightStartX)
            ),
            y1: Math.min(origHeight, Math.ceil(anchor.bbox.y1 + 0.32 * ah)),
          },
          // Below strip
          {
            x0: Math.max(0, Math.floor(anchor.bbox.x0 - 0.2 * aw)),
            y0: Math.max(0, Math.floor(anchor.bbox.y1 - 2)),
            x1: Math.ceil(
              clampRightEdge(
                anchor.bbox.x1 + Math.max(2.0 * aw, origWidth * 0.24),
                Math.max(0, Math.floor(anchor.bbox.x0 - 0.2 * aw))
              )
            ),
            y1: Math.min(origHeight, Math.ceil(anchor.bbox.y1 + 1.65 * ah)),
          },
        ];

        let recoveredRight = false;
        for (let sIdx = 0; sIdx < stripDefs.length; sIdx++) {
          if (sIdx === 1 && recoveredRight) break;
          const st = stripDefs[sIdx];
          const stW = st.x1 - st.x0;
          const stH = st.y1 - st.y0;
          if (stW < 20 || stH < 10) continue;

          const upW = Math.min(1200, Math.max(32, Math.round(stW * 2.5)));
          const upH = Math.min(240, Math.max(32, Math.round(stH * 2.5)));
          const stBuf = await adapter.renderSubRegion(st.x0, st.y0, stW, stH, upW, upH);
          enhanceDotMatrixInPlace(stBuf.rgba, stBuf.width, stBuf.height);

          const inkBounds = findHorizontalInkBounds(stBuf.rgba, stBuf.width, stBuf.height);
          if (!inkBounds) continue;

          const recCrop = resizeRgbaSubRectToRec48(
            stBuf.rgba,
            stBuf.width,
            stBuf.height,
            inkBounds.x0,
            inkBounds.y0,
            inkBounds.x1,
            inkBounds.y1
          );
          if (!recCrop) continue;

          const recRes = await runRecFromBuffer(recCrop, false);
          if (!recRes.text || recRes.confidence < 0.5) continue;

          const mappedX0 = Math.max(0, Math.round(st.x0 + (inkBounds.x0 / stBuf.width) * stW));
          const mappedX1 = Math.min(origWidth, Math.round(st.x0 + (inkBounds.x1 / stBuf.width) * stW));
          if (mappedX1 - mappedX0 < 6) continue;

          upsertLine({
            text: recRes.text,
            confidence: recRes.confidence,
            bbox: {
              x0: mappedX0,
              y0: st.y0,
              x1: mappedX1,
              y1: st.y1,
            },
            fromDotMatrixPass: true,
          });
          recoveredRight = true;
        }
      }
    }
  }

  // ─── Pass 2 (Case B): Vertical / 90°/270°-Rotated Statutory Strip Recovery ───
  const needsStatutoryMarginPass =
    isStatutoryCandidatePanel && !hasAllKeyStatutorySignals(panel, origWidth, origHeight, lines);

  if (needsStatutoryMarginPass) {
    if (onBoxProgress) onBoxProgress(0.84);

    const leftStripW = Math.max(32, Math.round(origWidth * 0.38));
    const rightStripX = Math.max(0, Math.floor(origWidth * 0.62));
    const rightStripW = Math.max(32, origWidth - rightStripX);

    const strips: Array<{ cropX: number; cropY: number; cropW: number; cropH: number }> = [
      { cropX: 0, cropY: 0, cropW: leftStripW, cropH: origHeight },
      { cropX: rightStripX, cropY: 0, cropW: rightStripW, cropH: origHeight },
    ];

    const rotationAngles: Array<90 | 270> = [270, 90];

    for (const strip of strips) {
      const rotOrigW = strip.cropH;
      const rotOrigH = strip.cropW;
      const { detW: mDetW, detH: mDetH } = computeDetDims(rotOrigW, rotOrigH, 1280);

      for (const deg of rotationAngles) {
        const stripBuf = await adapter.renderMarginRotated(
          strip.cropX,
          strip.cropY,
          strip.cropW,
          strip.cropH,
          mDetW,
          mDetH,
          deg
        );

        enhanceContrastInPlace(stripBuf.rgba, stripBuf.width, stripBuf.height, "inkjet");

        const stripBoxes = await runDet(
          stripBuf.rgba,
          stripBuf.width,
          stripBuf.height,
          rotOrigW,
          rotOrigH,
          0.22,
          0.35,
          1.7
        );

        for (const sb of stripBoxes) {
          const mappedBbox = mapRotatedMarginBox(sb, strip, deg, origWidth, origHeight);
          if (mappedBbox.x1 - mappedBbox.x0 < 4 || mappedBbox.y1 - mappedBbox.y0 < 4) continue;

          const existingIdx = lines.findIndex((existing) =>
            boxesOverlapStrongly(existing.bbox, mappedBbox)
          );
          if (
            existingIdx >= 0 &&
            lines[existingIdx].isRotatedStrip &&
            lines[existingIdx].confidence >= 0.8
          ) {
            continue;
          }

          const primaryRot = deg;
          const secondaryRot: 90 | 270 = deg === 270 ? 90 : 270;

          const rPrimary = await runRecOnCrop(
            {
              ...mappedBbox,
              cx: (mappedBbox.x0 + mappedBbox.x1) / 2,
              cy: (mappedBbox.y0 + mappedBbox.y1) / 2,
              obbW: mappedBbox.x1 - mappedBbox.x0,
              obbH: mappedBbox.y1 - mappedBbox.y0,
              rectifyAngleRad: 0,
              extraRotateDeg: primaryRot,
              targetHeight: REC_HEIGHT,
              contrastMode: "inkjet",
            },
            false
          );

          let best = rPrimary;
          if (rPrimary.confidence < 0.72) {
            const rSecondary = await runRecOnCrop(
              {
                ...mappedBbox,
                cx: (mappedBbox.x0 + mappedBbox.x1) / 2,
                cy: (mappedBbox.y0 + mappedBbox.y1) / 2,
                obbW: mappedBbox.x1 - mappedBbox.x0,
                obbH: mappedBbox.y1 - mappedBbox.y0,
                rectifyAngleRad: 0,
                extraRotateDeg: secondaryRot,
                targetHeight: REC_HEIGHT,
                contrastMode: "inkjet",
              },
              false
            );
            if (
              scoreOrientationCandidate(rSecondary.text, rSecondary.confidence) >
              scoreOrientationCandidate(rPrimary.text, rPrimary.confidence)
            ) {
              best = rSecondary;
            }
          }

          const hasUsefulDigits = /\d/.test(best.text);
          const minConf = hasUsefulDigits ? 0.35 : 0.42;
          if (!best.text || best.confidence < minConf) continue;

          if (existingIdx >= 0) {
            const existing = lines[existingIdx];
            if (
              scoreOrientationCandidate(best.text, best.confidence) >
              scoreOrientationCandidate(existing.text, existing.confidence) + 0.04
            ) {
              lines[existingIdx] = {
                text: best.text,
                confidence: best.confidence,
                bbox: mappedBbox,
                isRotatedStrip: true,
              };
            }
          } else {
            lines.push({
              text: best.text,
              confidence: best.confidence,
              bbox: mappedBbox,
              isRotatedStrip: true,
            });
          }
        }
      }
    }
  }

  if (onBoxProgress) onBoxProgress(1);

  const avgConfidence =
    lines.length > 0
      ? (lines.reduce((acc, l) => acc + l.confidence, 0) / lines.length) * 100
      : 0;

  return {
    lines,
    rawText: lines.map((l) => l.text).join("\n"),
    avgConfidence,
  };
}
