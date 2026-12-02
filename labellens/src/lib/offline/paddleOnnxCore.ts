/**
 * paddleOnnxCore.ts — Shared PaddleOCR PP-OCRv5 ONNX Runtime Inference Core
 *
 * Zero DOM assumptions: accepts any ImageRasterAdapter (OffscreenCanvas in Web Worker,
 * or Sharp in headless Node tests) so both browser offline scans and automated tests
 * exercise the exact same DBNet++ detection, rotated strip rectification, and CTC recognition logic.
 */

import type * as OrtTypes from "onnxruntime-web";
import {
  decodeCtcPredictions,
  enhanceContrastInPlace,
  extractDbNetBoxes,
  type OrientedBox,
} from "./paddlePostProcess";
import {
  buildPanelSpatialRecord,
  extractFieldsFromSpatialOcr,
  type SpatialBBox,
} from "./offlineFieldParser";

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
  /** Target fixed height (48 for PP-OCRv5 rec) */
  targetHeight: number;
  /** Optional inkjet grayscale boost */
  contrastMode?: "none" | "gentle" | "inkjet";
}

export interface ImageRasterAdapter {
  origWidth: number;
  origHeight: number;
  /** Render full original image scaled into a target det buffer (multiples of 32) */
  renderScaledDet(detW: number, detH: number, contrastMode?: "gentle" | "inkjet"): Promise<RasterBuffer>;
  /** Render a rotated cropped sub-region of the original image for margin det pass */
  renderMarginRotated?(
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number,
    targetDetW: number,
    targetDetH: number,
    rotateDeg: 90 | 270
  ): Promise<RasterBuffer>;
  /** Legacy 90° margin rotation helper (kept for adapter compatibility) */
  renderMarginRotated90(
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number,
    targetDetW: number,
    targetDetH: number
  ): Promise<RasterBuffer>;
  /** Crop & rectify a detected line box to exact proportional width at targetHeight (paddedWidth optional) */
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
}

const REC_HEIGHT = 48;
const DET_MEAN = [0.485, 0.456, 0.406] as const;
const DET_STD = [0.229, 0.224, 0.225] as const;

export function computeDetDims(origW: number, origH: number, maxLongEdge = 960): { detW: number; detH: number } {
  const longEdge = Math.max(origW, origH, 1);
  const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : Math.min(1.5, maxLongEdge / longEdge);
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
    // PaddleOCR inference.yml: img_mode BGR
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
  const data = new Float32Array(3 * hw); // Right-padding naturally stays 0.0
  const maxX = Math.min(contentWidth, tensorWidth);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * tensorWidth;
    for (let x = 0; x < maxX; x++) {
      const p = (y * contentWidth + x) * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const idx = rowOffset + x;
      // BGR normalized to [-1, 1]
      data[idx] = (b / 255 - 0.5) / 0.5;
      data[hw + idx] = (g / 255 - 0.5) / 0.5;
      data[2 * hw + idx] = (r / 255 - 0.5) / 0.5;
    }
  }
  return data;
}

/**
 * Scores recognition candidate quality when comparing 90° vs 270° (or 0° vs 180°).
 * Favors high CTC confidence AND clean readable alphanumeric tokens over inverted symbol gibberish.
 */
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
    return {
      x0: clampX(strip.cropX + (strip.cropW - sb.y1)),
      x1: clampX(strip.cropX + (strip.cropW - sb.y0)),
      y0: clampY(strip.cropY + sb.x0),
      y1: clampY(strip.cropY + sb.x1),
    };
  }

  return {
    x0: clampX(strip.cropX + sb.y0),
    x1: clampX(strip.cropX + sb.y1),
    y0: clampY(strip.cropY + (strip.cropH - sb.x1)),
    y1: clampY(strip.cropY + (strip.cropH - sb.x0)),
  };
}

function boxesOverlapStrongly(a: SpatialBBox, b: SpatialBBox): boolean {
  const ix0 = Math.max(a.x0, b.x0);
  const iy0 = Math.max(a.y0, b.y0);
  const ix1 = Math.min(a.x1, b.x1);
  const iy1 = Math.min(a.y1, b.y1);
  if (ix1 <= ix0 || iy1 <= iy0) return false;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const minArea = Math.max(1, Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)));
  return inter / minArea > 0.55;
}

export async function runPaddleOcrOnRaster(params: {
  ort: typeof OrtTypes;
  detSession: OrtTypes.InferenceSession;
  recSession: OrtTypes.InferenceSession;
  charTable: string[];
  adapter: ImageRasterAdapter;
  panel: string;
  dbPanel: "front" | "ingredients" | "nutrition" | "declaration";
  onBoxProgress?: (fraction: number) => void;
}): Promise<{ lines: DetectedSpatialLine[]; rawText: string; avgConfidence: number }> {
  const { ort, detSession, recSession, charTable, adapter, panel, dbPanel, onBoxProgress } = params;
  const { origWidth, origHeight } = adapter;

  async function runDet(
    rgba: Uint8ClampedArray,
    detW: number,
    detH: number,
    refW: number,
    refH: number,
    thresh = 0.3,
    boxThresh = 0.44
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
        unclipRatio: 1.5,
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

  async function runRecOnCrop(req: CropRequest): Promise<{ text: string; confidence: number }> {
    const rendered = await adapter.renderRecCrop(req);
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

  // ─── Pass 1: Full-Panel Scene-Text Detection & Recognition ───
  const { detW, detH } = computeDetDims(origWidth, origHeight, 960);
  const scaledDet = await adapter.renderScaledDet(detW, detH, "gentle");
  const boxes = await runDet(scaledDet.rgba, scaledDet.width, scaledDet.height, origWidth, origHeight);

  const lines: DetectedSpatialLine[] = [];
  const totalBoxes = Math.max(1, boxes.length);

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (onBoxProgress && i % 6 === 0) {
      onBoxProgress((i / totalBoxes) * 0.75);
    }

    if (b.isVerticalStrip) {
      // Automatic Vertical Strip Rectification: test BOTH 90° and 270°, keep higher confidence
      const r90 = await runRecOnCrop({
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
      });
      const r270 = await runRecOnCrop({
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
      });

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

    // Horizontal or tilted/curved text line (deskew with -b.angleRad when tilted)
    const primary = await runRecOnCrop({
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
    });

    let chosen = primary;
    // Quick 180° sanity check ONLY if confidence is low (< 0.58)
    if (primary.confidence < 0.58 && (b.x1 - b.x0) > 40) {
      const flipped = await runRecOnCrop({
        x0: b.x0,
        y0: b.y0,
        x1: b.x1,
        y1: b.y1,
        cx: b.cx,
        cy: b.cy,
        obbW: b.obbW,
        obbH: b.obbH,
        rectifyAngleRad: -b.angleRad,
        extraRotateDeg: 180,
        targetHeight: REC_HEIGHT,
        contrastMode: "gentle",
      });
      if (
        scoreOrientationCandidate(flipped.text, flipped.confidence) >
        scoreOrientationCandidate(primary.text, primary.confidence) + 0.08
      ) {
        chosen = flipped;
      }
    }

    if (chosen.text) {
      lines.push({
        text: chosen.text,
        confidence: chosen.confidence,
        bbox: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 },
      });
    }
  }

  // ─── Pass 2: Guaranteed Dual-Rotation (270° & 90°) Statutory Margin Pass ───
  // Triggered on declaration / nutrition / full_pack whenever ANY of mrp, batch_number,
  // date_of_manufacture, or best_before is missing after Pass 1.
  const needsStatutoryMarginPass =
    (dbPanel === "declaration" || dbPanel === "nutrition" || panel === "full_pack") &&
    !hasAllKeyStatutorySignals(panel, origWidth, origHeight, lines);

  if (needsStatutoryMarginPass) {
    if (onBoxProgress) onBoxProgress(0.8);

    const leftStripW = Math.max(32, Math.round(origWidth * 0.38));
    const rightStripX = Math.max(0, Math.floor(origWidth * 0.62));
    const rightStripW = Math.max(32, origWidth - rightStripX);

    const strips: Array<{ cropX: number; cropY: number; cropW: number; cropH: number }> = [
      { cropX: 0, cropY: 0, cropW: leftStripW, cropH: origHeight },
      { cropX: rightStripX, cropY: 0, cropW: rightStripW, cropH: origHeight },
    ];

    const rotationAngles: Array<90 | 270> = adapter.renderMarginRotated ? [270, 90] : [90];

    for (const strip of strips) {
      const rotOrigW = strip.cropH;
      const rotOrigH = strip.cropW;
      const { detW: mDetW, detH: mDetH } = computeDetDims(rotOrigW, rotOrigH, 1280);

      for (const deg of rotationAngles) {
        const stripBuf = adapter.renderMarginRotated
          ? await adapter.renderMarginRotated(
              strip.cropX,
              strip.cropY,
              strip.cropW,
              strip.cropH,
              mDetW,
              mDetH,
              deg
            )
          : await adapter.renderMarginRotated90(
              strip.cropX,
              strip.cropY,
              strip.cropW,
              strip.cropH,
              mDetW,
              mDetH
            );

        enhanceContrastInPlace(stripBuf.rgba, stripBuf.width, stripBuf.height, "inkjet");

        const stripBoxes = await runDet(
          stripBuf.rgba,
          stripBuf.width,
          stripBuf.height,
          rotOrigW,
          rotOrigH,
          0.24,
          0.36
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

          const rPrimary = await runRecOnCrop({
            ...mappedBbox,
            cx: (mappedBbox.x0 + mappedBbox.x1) / 2,
            cy: (mappedBbox.y0 + mappedBbox.y1) / 2,
            obbW: mappedBbox.x1 - mappedBbox.x0,
            obbH: mappedBbox.y1 - mappedBbox.y0,
            rectifyAngleRad: 0,
            extraRotateDeg: primaryRot,
            targetHeight: REC_HEIGHT,
            contrastMode: "inkjet",
          });

          let best = rPrimary;
          if (rPrimary.confidence < 0.72) {
            const rSecondary = await runRecOnCrop({
              ...mappedBbox,
              cx: (mappedBbox.x0 + mappedBbox.x1) / 2,
              cy: (mappedBbox.y0 + mappedBbox.y1) / 2,
              obbW: mappedBbox.x1 - mappedBbox.x0,
              obbH: mappedBbox.y1 - mappedBbox.y0,
              rectifyAngleRad: 0,
              extraRotateDeg: secondaryRot,
              targetHeight: REC_HEIGHT,
              contrastMode: "inkjet",
            });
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
