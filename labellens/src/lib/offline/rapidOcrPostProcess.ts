/**
 * rapidOcrPostProcess.ts — Pure-TypeScript DBNet++ box extraction, PCA oriented bounds,
 * dot-matrix morphological bridging, percentile contrast stretching, and RapidOCR CTC decoding.
 * Zero DOM / OpenCV / external runtime dependencies.
 */

export interface OrientedBox {
  /** Axis-aligned bounding box in original image pixel coordinates */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Center X in original image pixels */
  cx: number;
  /** Center Y in original image pixels */
  cy: number;
  /** Oriented width along principal axis (pixels) */
  obbW: number;
  /** Oriented height perpendicular to principal axis (pixels) */
  obbH: number;
  /** Principal orientation angle in radians (-PI/2 .. PI/2) */
  angleRad: number;
  /** Mean DBNet probability score inside the detected component */
  score: number;
  /** True when the raw axis-aligned region is a vertical strip (height > width * 1.35) */
  isVerticalStrip: boolean;
}

export interface DbPostProcessOptions {
  /** Pixel probability threshold (default 0.25) */
  thresh?: number;
  /** Minimum mean probability score to accept a box (default 0.45) */
  boxThresh?: number;
  /** Minimum pixel area in the probability map (default 8) */
  minArea?: number;
  /** DBNet unclip expansion ratio (default 1.8) */
  unclipRatio?: number;
  /** Max candidate boxes to return (default 200) */
  maxCandidates?: number;
  /** Split vertically merged multi-line components using horizontal projection valleys */
  splitTallHorizontalRows?: boolean;
}

export interface CtcDecodeResult {
  text: string;
  /** Mean character confidence in 0..1 */
  confidence: number;
}

/**
 * Builds the CTC character lookup table from RapidOCR `en_dict.txt`.
 * `en_PP-OCRv4_rec_infer.onnx` (`numClasses = 97`) layout:
 *   0: CTC blank ""
 *   1..dict.length: dictionary characters (95 entries)
 *   dict.length + 1: space " "
 */
export function buildRapidCharTable(dictText: string, expectedClasses = 97): string[] {
  const dictLines = dictText
    .split(/\r?\n/)
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.length > 0);

  const table = ["", ...dictLines];
  while (table.length < expectedClasses) {
    table.push(" ");
  }
  return table;
}

/**
 * Greedy CTC decoder for RapidOCR recognition output (`[1, seqLen, numClasses]` softmax probs).
 */
export function decodeCtcPredictions(
  probs: Float32Array,
  seqLen: number,
  numClasses: number,
  charTable: string[]
): CtcDecodeResult {
  let text = "";
  let prevId = 0;
  let probSum = 0;
  let count = 0;

  for (let s = 0; s < seqLen; s++) {
    const base = s * numClasses;
    let bestId = 0;
    let bestProb = -Infinity;

    for (let c = 0; c < numClasses; c++) {
      const p = probs[base + c];
      if (p > bestProb) {
        bestProb = p;
        bestId = c;
      }
    }

    if (bestId !== 0 && bestId !== prevId) {
      const ch = charTable[bestId] ?? "";
      if (ch) {
        text += ch;
        probSum += Math.max(0, Math.min(1, bestProb));
        count++;
      }
    }
    prevId = bestId;
  }

  return {
    text: text.replace(/\s+/g, " ").trim(),
    confidence: count > 0 ? probSum / count : 0,
  };
}

/**
 * Splits a tall multi-row horizontal component into individual tight text-line Y-intervals
 * whenever horizontal probability projection reveals clear inter-line valleys.
 */
function splitComponentRowsByProjection(
  probMap: Float32Array,
  mapW: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  thresh: number
): Array<{ y0: number; y1: number; x0: number; x1: number }> {
  const spanH = maxY - minY + 1;
  if (spanH < 14) {
    return [{ y0: minY, y1: maxY, x0: minX, x1: maxX }];
  }

  const rowScores = new Float32Array(spanH);
  let globalPeak = 0;
  for (let y = minY; y <= maxY; y++) {
    let rowMax = 0;
    let active = 0;
    for (let x = minX; x <= maxX; x++) {
      const p = probMap[y * mapW + x];
      if (p > thresh) {
        active++;
        if (p > rowMax) rowMax = p;
      }
    }
    const score = active > 0 ? rowMax : 0;
    rowScores[y - minY] = score;
    if (score > globalPeak) globalPeak = score;
  }

  if (globalPeak <= thresh) {
    return [{ y0: minY, y1: maxY, x0: minX, x1: maxX }];
  }

  const valleyCut = Math.max(thresh * 0.9, globalPeak * 0.38);
  const bands: Array<{ y0: number; y1: number; x0: number; x1: number }> = [];
  let inBand = false;
  let bandStart = minY;

  for (let i = 0; i < spanH; i++) {
    const active = rowScores[i] > valleyCut;
    if (active && !inBand) {
      inBand = true;
      bandStart = minY + i;
    } else if (!active && inBand) {
      inBand = false;
      const bandEnd = minY + i - 1;
      if (bandEnd - bandStart + 1 >= 3) {
        bands.push({ y0: bandStart, y1: bandEnd, x0: minX, x1: maxX });
      }
    }
  }
  if (inBand && maxY - bandStart + 1 >= 3) {
    bands.push({ y0: bandStart, y1: maxY, x0: minX, x1: maxX });
  }

  if (bands.length <= 1) {
    return [{ y0: minY, y1: maxY, x0: minX, x1: maxX }];
  }

  // Refine tight X bounds per split band
  return bands.map((b) => {
    let bx0 = maxX;
    let bx1 = minX;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (probMap[y * mapW + x] > thresh) {
          if (x < bx0) bx0 = x;
          if (x > bx1) bx1 = x;
        }
      }
    }
    return bx1 >= bx0 ? { y0: b.y0, y1: b.y1, x0: bx0, x1: bx1 } : b;
  });
}

/**
 * Extracts unclipped oriented text line boxes from a DBNet++ probability map
 * using iterative BFS connected-component labeling + PCA principal-axis projection.
 */
export function extractDbNetBoxes(
  probMap: Float32Array,
  mapW: number,
  mapH: number,
  origW: number,
  origH: number,
  options: DbPostProcessOptions = {}
): OrientedBox[] {
  const thresh = options.thresh ?? 0.25;
  const boxThresh = options.boxThresh ?? 0.45;
  const minArea = options.minArea ?? 8;
  const unclipRatio = options.unclipRatio ?? 1.8;
  const maxCandidates = options.maxCandidates ?? 200;
  const splitTall = options.splitTallHorizontalRows ?? false;

  const total = mapW * mapH;
  if (total === 0 || probMap.length < total) return [];

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const scaleX = origW / mapW;
  const scaleY = origH / mapH;

  const compPixels = new Int32Array(total);
  const candidates: OrientedBox[] = [];

  const dx = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let idx = 0; idx < total; idx++) {
    if (visited[idx] || probMap[idx] <= thresh) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = idx;
    visited[idx] = 1;

    let area = 0;
    let perimeter = 0;
    let probSum = 0;
    let minX = mapW;
    let minY = mapH;
    let maxX = 0;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;

    while (head < tail) {
      const curr = queue[head++];
      compPixels[area++] = curr;

      const cx = curr % mapW;
      const cy = (curr / mapW) | 0;
      probSum += probMap[curr];
      sumX += cx;
      sumY += cy;

      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      let boundary = false;
      for (let k = 0; k < 8; k++) {
        const nx = cx + dx[k];
        const ny = cy + dy[k];
        if (nx < 0 || nx >= mapW || ny < 0 || ny >= mapH) {
          boundary = true;
          continue;
        }
        const nIdx = ny * mapW + nx;
        if (probMap[nIdx] <= thresh) {
          if (k === 1 || k === 3 || k === 4 || k === 6) boundary = true;
          continue;
        }
        if (!visited[nIdx]) {
          visited[nIdx] = 1;
          queue[tail++] = nIdx;
        }
      }
      if (boundary) perimeter++;
    }

    if (area < minArea) continue;
    const meanScore = probSum / area;
    if (meanScore < boxThresh) continue;

    const rawW = maxX - minX + 1;
    const rawH = maxY - minY + 1;
    if (splitTall && rawH >= 18 && rawW > rawH * 0.8) {
      const splitBands = splitComponentRowsByProjection(probMap, mapW, minX, maxX, minY, maxY, thresh);
      if (splitBands.length > 1) {
        for (const sb of splitBands) {
          const bandH = sb.y1 - sb.y0 + 1;
          const bandW = sb.x1 - sb.x0 + 1;
          const expand = Math.max(1.2, Math.min(10, (bandH * unclipRatio) * 0.28));
          const ax0 = Math.max(0, Math.floor((sb.x0 - expand * 0.85) * scaleX));
          const ay0 = Math.max(0, Math.floor((sb.y0 - expand * 0.65) * scaleY));
          const ax1 = Math.min(origW, Math.ceil((sb.x1 + 1 + expand * 0.85) * scaleX));
          const ay1 = Math.min(origH, Math.ceil((sb.y1 + 1 + expand * 0.65) * scaleY));
          const boxW = ax1 - ax0;
          const boxH = ay1 - ay0;
          if (boxW < 4 || boxH < 4 || bandW < 2) continue;
          candidates.push({
            x0: ax0,
            y0: ay0,
            x1: ax1,
            y1: ay1,
            cx: (ax0 + ax1) / 2,
            cy: (ay0 + ay1) / 2,
            obbW: boxW,
            obbH: boxH,
            angleRad: 0,
            score: meanScore,
            isVerticalStrip: boxH > boxW * 1.35,
          });
        }
        continue;
      }
    }

    const expand = Math.max(1.4, Math.min(16, (area * unclipRatio) / Math.max(4, perimeter)));

    const ax0 = Math.max(0, Math.floor((minX - expand * 0.88) * scaleX));
    const ay0 = Math.max(0, Math.floor((minY - expand * 0.82) * scaleY));
    const ax1 = Math.min(origW, Math.ceil((maxX + 1 + expand * 0.88) * scaleX));
    const ay1 = Math.min(origH, Math.ceil((maxY + 1 + expand * 0.82) * scaleY));

    const boxW = ax1 - ax0;
    const boxH = ay1 - ay0;
    if (boxW < 4 || boxH < 4) continue;

    const meanX = (sumX / area) * scaleX;
    const meanY = (sumY / area) * scaleY;
    let mu20 = 0;
    let mu02 = 0;
    let mu11 = 0;

    for (let i = 0; i < area; i++) {
      const p = compPixels[i];
      const px = (p % mapW) * scaleX - meanX;
      const py = ((p / mapW) | 0) * scaleY - meanY;
      mu20 += px * px;
      mu02 += py * py;
      mu11 += px * py;
    }

    let angleRad = 0;
    if (Math.abs(mu20 - mu02) + Math.abs(mu11) > 1e-3) {
      angleRad = 0.5 * Math.atan2(2 * mu11, mu20 - mu02);
    }

    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (let i = 0; i < area; i++) {
      const p = compPixels[i];
      const px = (p % mapW) * scaleX - meanX;
      const py = ((p / mapW) | 0) * scaleY - meanY;
      const u = px * cosA + py * sinA;
      const v = -px * sinA + py * cosA;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const expandXOrig = expand * scaleX;
    const expandYOrig = expand * scaleY;
    const expandLong = Math.max(expandXOrig, expandYOrig) * 0.92;
    const expandShort = Math.max(expandXOrig, expandYOrig) * 0.82;

    let obbW = Math.max(8, maxU - minU + 2 * expandLong);
    let obbH = Math.max(8, maxV - minV + 2 * expandShort);

    const isVerticalStrip = boxH > boxW * 1.35;

    const absDeg = Math.abs((angleRad * 180) / Math.PI);
    if (absDeg < 5 || (absDeg > 42 && !isVerticalStrip)) {
      angleRad = 0;
      obbW = boxW;
      obbH = boxH;
    }

    candidates.push({
      x0: ax0,
      y0: ay0,
      x1: ax1,
      y1: ay1,
      cx: (ax0 + ax1) / 2,
      cy: (ay0 + ay1) / 2,
      obbW,
      obbH,
      angleRad,
      score: meanScore,
      isVerticalStrip,
    });
  }

  candidates.sort(
    (a, b) =>
      b.score * (b.x1 - b.x0 + (b.y1 - b.y0)) - a.score * (a.x1 - a.x0 + (a.y1 - a.y0))
  );
  const trimmed = candidates.slice(0, maxCandidates);

  trimmed.sort((a, b) => {
    const rowBand = Math.max(12, Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.55);
    if (Math.abs(a.cy - b.cy) <= rowBand) {
      return a.x0 - b.x0;
    }
    return a.y0 - b.y0;
  });

  return trimmed;
}

/**
 * Applies fast adaptive percentile contrast stretch in-place on RGBA buffers.
 * Used in Pass 1 ("gentle") and rotated margin crops ("inkjet").
 */
export function enhanceContrastInPlace(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mode: "gentle" | "inkjet" = "gentle"
): void {
  const len = width * height;
  if (len === 0 || rgba.length < len * 4) return;

  const hist = new Uint32Array(256);
  let sampleCount = 0;
  let minLum = 255;
  let maxLum = 0;
  for (let p = 0; p < len; p += 2) {
    const i = p * 4;
    const lum = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
    hist[lum]++;
    sampleCount++;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  if (maxLum - minLum < 10) return;

  const lowPct = mode === "inkjet" ? 0.02 : 0.015;
  const highPct = mode === "inkjet" ? 0.98 : 0.985;
  const lowTarget = Math.max(1, Math.floor(sampleCount * lowPct));
  const highTarget = Math.max(1, Math.floor(sampleCount * highPct));

  let cum = 0;
  let low = minLum;
  let high = maxLum;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= lowTarget) {
      low = v;
      break;
    }
  }
  cum = 0;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= highTarget) {
      high = v;
      break;
    }
  }

  // If sparse faint text occupies < 2% of pixels, fall back to 0.5th percentile
  if (high - low < 24 && maxLum - minLum >= 20) {
    const sparseLowTarget = Math.max(1, Math.floor(sampleCount * 0.005));
    cum = 0;
    for (let v = 0; v < 256; v++) {
      cum += hist[v];
      if (cum >= sparseLowTarget) {
        low = v;
        break;
      }
    }
  }

  const span = Math.max(24, high - low);
  const stretchGain = 255 / span;

  if (mode === "gentle") {
    if (stretchGain > 1.05 || low > 12) {
      for (let i = 0; i < len * 4; i += 4) {
        const r = rgba[i];
        const g = rgba[i + 1];
        const b = rgba[i + 2];
        const sr = Math.max(0, Math.min(255, (r - low) * stretchGain));
        const sg = Math.max(0, Math.min(255, (g - low) * stretchGain));
        const sb = Math.max(0, Math.min(255, (b - low) * stretchGain));
        rgba[i] = (r + sr) * 0.5;
        rgba[i + 1] = (g + sg) * 0.5;
        rgba[i + 2] = (b + sb) * 0.5;
      }
    }
    return;
  }

  // "inkjet" mode: percentile stretch to grayscale + light 3x3 dark-pixel bridging
  const gray = new Uint8ClampedArray(len);
  for (let p = 0; p < len; p++) {
    const i = p * 4;
    const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    const stretched = (lum - low) * stretchGain;
    gray[p] = Math.max(0, Math.min(255, Math.round(stretched)));
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      let minVal = gray[p];
      if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        // Gentle cross-neighbor erosion to bridge sparse inkjet dots without over-thickening dense text
        const nMin = Math.min(
          gray[p - width],
          gray[p + width],
          gray[p - 1],
          gray[p + 1]
        );
        minVal = Math.round(minVal * 0.35 + Math.min(minVal, nMin) * 0.65);
      }
      const i = p * 4;
      rgba[i] = minVal;
      rgba[i + 1] = minVal;
      rgba[i + 2] = minVal;
    }
  }
}

/**
 * Universal Dot-Matrix Morphological Bridging filter (Phase 2, Case A):
 *   1. Grayscale conversion
 *   2. Local 2nd-98th percentile contrast stretch -> [0..255]
 *      (snaps faint light-grey dots [160..225] on white [245] to crisp black-on-white)
 *   3. Full 3x3 morphological min-filter (dark-pixel erosion) to physically bridge
 *      separated inkjet dots into continuous strokes for DBNet++ & CTC recognition.
 */
export function enhanceDotMatrixInPlace(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): void {
  const len = width * height;
  if (len === 0 || rgba.length < len * 4) return;

  const gray = new Uint8ClampedArray(len);
  const hist = new Uint32Array(256);
  let minLum = 255;
  let maxLum = 0;

  for (let p = 0; p < len; p++) {
    const i = p * 4;
    const lum = Math.max(
      0,
      Math.min(255, Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]))
    );
    gray[p] = lum;
    hist[lum]++;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  // Blank or near-uniform region: leave white so we never amplify background noise
  if (maxLum - minLum < 10) {
    rgba.fill(255);
    for (let p = 0; p < len; p++) rgba[p * 4 + 3] = 255;
    return;
  }

  const p2Target = Math.max(1, Math.floor(len * 0.02));
  const p98Target = Math.max(1, Math.floor(len * 0.98));

  let cum = 0;
  let low = minLum;
  let high = maxLum;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= p2Target) {
      low = v;
      break;
    }
  }
  cum = 0;
  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum >= p98Target) {
      high = v;
      break;
    }
  }

  // When faint dots cover < 2% of a wide white box, drop low percentile to 0.4%
  if (high - low < 22) {
    const pSparseTarget = Math.max(1, Math.floor(len * 0.004));
    cum = 0;
    for (let v = 0; v < 256; v++) {
      cum += hist[v];
      if (cum >= pSparseTarget) {
        low = v;
        break;
      }
    }
  }

  const span = Math.max(20, high - low);
  const gain = 255 / span;

  for (let p = 0; p < len; p++) {
    const stretched = Math.max(0, Math.min(255, Math.round((gray[p] - low) * gain)));
    gray[p] = stretched;
  }

  // Cross-neighborhood 3x3 morphological min-filter (dark-pixel erosion)
  // Bridges horizontal & vertical inkjet dot gaps without filling in hollow loops (0, D, 6, 8)
  for (let y = 0; y < height; y++) {
    const yPrev = y > 0 ? y - 1 : 0;
    const yNext = y < height - 1 ? y + 1 : height - 1;
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x < width - 1 ? x + 1 : width - 1;
      const center = gray[rowOff + x];
      const crossMin = Math.min(
        center,
        gray[yPrev * width + x],
        gray[yNext * width + x],
        gray[rowOff + xPrev],
        gray[rowOff + xNext]
      );
      const val = Math.round(center * 0.25 + crossMin * 0.75);
      const i = (rowOff + x) * 4;
      rgba[i] = val;
      rgba[i + 1] = val;
      rgba[i + 2] = val;
      rgba[i + 3] = 255;
    }
  }
}

/**
 * Finds tight horizontal ink bounds (with small padding) inside an enhanced grayscale RGBA buffer.
 * Stops before distant vertical box borders separated by a wide blank gap (>= height * 0.65).
 * Returns null if the buffer contains almost no ink pixels (blank strip).
 */
export function findHorizontalInkBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  darkThresh = 210,
  padPx = 10
): { x0: number; y0: number; x1: number; y1: number; inkPixels: number } | null {
  if (width <= 0 || height <= 0) return null;

  const yStart = Math.min(height - 1, Math.max(0, Math.floor(height * 0.12)));
  const yEnd = Math.max(yStart + 1, Math.ceil(height * 0.88));
  const rowSpan = Math.max(1, yEnd - yStart);

  let minX = width;
  let maxX = -1;
  let inkPixels = 0;
  let blankRun = 0;
  const maxBlankGap = Math.max(28, Math.round(height * 0.65));

  for (let x = 0; x < width; x++) {
    let colDark = 0;
    for (let y = yStart; y < yEnd; y++) {
      const i = (y * width + x) * 4;
      const lum = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
      if (lum < darkThresh) {
        colDark++;
      }
    }
    const isVerticalBorderLine = colDark >= rowSpan * 0.85;
    if (colDark >= 2 && !isVerticalBorderLine) {
      if (maxX >= 0 && blankRun >= maxBlankGap && inkPixels >= 24) {
        break;
      }
      blankRun = 0;
      inkPixels += colDark;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    } else if (maxX >= 0) {
      blankRun++;
    }
  }

  if (maxX < minX || inkPixels < 12) return null;

  let minY = yEnd;
  let maxY = yStart;
  for (let y = yStart; y < yEnd; y++) {
    let rowDark = 0;
    for (let x = minX; x <= maxX; x++) {
      const i = (y * width + x) * 4;
      const lum = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
      if (lum < darkThresh) rowDark++;
    }
    if (rowDark >= 2) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const x0 = Math.max(0, minX - padPx);
  const x1 = Math.min(width, maxX + 1 + padPx);
  const y0 = Math.max(0, minY - Math.max(8, Math.round(height * 0.12)));
  const y1 = Math.min(height, maxY + Math.max(8, Math.round(height * 0.12)));
  if (x1 - x0 < 8 || y1 - y0 < 6) return null;
  return { x0, y0, x1, y1, inkPixels };
}
