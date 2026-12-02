/**
 * paddlePostProcess.ts — Pure-TypeScript DBNet++ box extraction, PCA oriented bounds,
 * and PaddleOCR CTC decoding utilities. Zero DOM / OpenCV / external runtime deps.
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
  /** Pixel probability threshold (default 0.30) */
  thresh?: number;
  /** Minimum mean probability score to accept a box (default 0.45) */
  boxThresh?: number;
  /** Minimum pixel area in the probability map (default 10) */
  minArea?: number;
  /** DBNet unclip expansion ratio (default 1.5) */
  unclipRatio?: number;
  /** Max candidate boxes to return (default 180) */
  maxCandidates?: number;
}

export interface CtcDecodeResult {
  text: string;
  /** Mean character confidence in 0..1 */
  confidence: number;
}

/**
 * Loads and builds the full CTC token table from `dict.txt` contents.
 * PP-OCRv5 English rec (`numClasses = 438`) layout:
 *   0: CTC blank ""
 *   1..dict.length: dictionary characters
 *   dict.length + 1: space " "
 */
export function buildPaddleCharTable(dictText: string, expectedClasses = 438): string[] {
  const dictLines = dictText
    .split(/\r?\n/)
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l.length > 0);

  const table = ["", ...dictLines];
  if (table.length < expectedClasses) {
    table.push(" ");
  }
  while (table.length < expectedClasses) {
    table.push(" ");
  }
  return table;
}

/**
 * Greedy CTC decoder for PaddleOCR recognition output (`[1, seqLen, numClasses]` post-softmax probs).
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
 * Extracts unclipped oriented text line boxes from a DBNet++ probability map
 * using fast iterative BFS connected-component labeling + PCA principal-axis projection.
 */
export function extractDbNetBoxes(
  probMap: Float32Array,
  mapW: number,
  mapH: number,
  origW: number,
  origH: number,
  options: DbPostProcessOptions = {}
): OrientedBox[] {
  const thresh = options.thresh ?? 0.3;
  const boxThresh = options.boxThresh ?? 0.44;
  const minArea = options.minArea ?? 10;
  const unclipRatio = options.unclipRatio ?? 1.5;
  const maxCandidates = options.maxCandidates ?? 180;

  const total = mapW * mapH;
  if (total === 0 || probMap.length < total) return [];

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const scaleX = origW / mapW;
  const scaleY = origH / mapH;

  // Component scratch storage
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

    // DBNet unclip expansion distance in map pixels
    const expand = Math.max(1.5, Math.min(18, (area * unclipRatio) / Math.max(4, perimeter)));

    // Axis-aligned unclipped bounds in original coordinates
    const ax0 = Math.max(0, Math.floor((minX - expand * 0.9) * scaleX));
    const ay0 = Math.max(0, Math.floor((minY - expand * 0.9) * scaleY));
    const ax1 = Math.min(origW, Math.ceil((maxX + 1 + expand * 0.9) * scaleX));
    const ay1 = Math.min(origH, Math.ceil((maxY + 1 + expand * 0.9) * scaleY));

    const boxW = ax1 - ax0;
    const boxH = ay1 - ay0;
    if (boxW < 4 || boxH < 4) continue;

    // Compute PCA angle for tilted/curved packaging lines (using original-aspect coordinates)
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

    // Project pixels onto principal axis to measure true oriented width & height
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
    const expandLong = Math.max(expandXOrig, expandYOrig) * 0.95;
    const expandShort = Math.max(expandXOrig, expandYOrig) * 0.85;

    let obbW = Math.max(8, maxU - minU + 2 * expandLong);
    let obbH = Math.max(8, maxV - minV + 2 * expandShort);

    // Ensure obbW >= obbH; if rotated ~90 deg, mark vertical strip cleanly
    const isVerticalStrip = boxH > boxW * 1.35;

    // Normalize near-axis angles so horizontal lines stay razor crisp
    const absDeg = Math.abs((angleRad * 180) / Math.PI);
    if (absDeg < 5) {
      angleRad = 0;
      obbW = boxW;
      obbH = boxH;
    } else if (absDeg > 42 && !isVerticalStrip) {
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

  // Sort by highest DBNet confidence and area, keep top candidates
  candidates.sort((a, b) => b.score * ((b.x1 - b.x0) + (b.y1 - b.y0)) - a.score * ((a.x1 - a.x0) + (a.y1 - a.y0)));
  const trimmed = candidates.slice(0, maxCandidates);

  // Reading order sort (top-to-bottom, left-to-right)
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
 * Fast adaptive histogram stretch + optional unsharp mask inside a Worker ImageData buffer.
 * Operates in-place on RGBA Uint8ClampedArray for glare suppression on glossy packs and faint inkjet stamps.
 */
export function enhanceContrastInPlace(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mode: "gentle" | "inkjet" = "gentle"
): void {
  const len = width * height;
  if (len === 0 || rgba.length < len * 4) return;

  // Sample luminance percentiles (every 4th pixel for <1.5ms speed)
  const hist = new Uint32Array(256);
  let sampleCount = 0;
  for (let p = 0; p < len; p += 4) {
    const i = p * 4;
    const lum = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8;
    hist[lum]++;
    sampleCount++;
  }

  const lowTarget = Math.max(1, Math.floor(sampleCount * (mode === "inkjet" ? 0.03 : 0.015)));
  const highTarget = Math.max(1, Math.floor(sampleCount * (mode === "inkjet" ? 0.96 : 0.985)));

  let cum = 0;
  let low = 0;
  let high = 255;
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

  const span = Math.max(32, high - low);
  const stretchGain = 255 / span;

  if (mode === "gentle") {
    // Soft stretch (blend 50% with original so color/gloss stays natural for DBNet & rec)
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

  // "inkjet" mode: grayscale contrast boost + 3x3 unsharp sharpening for faint dot-matrix stamps
  const gray = new Uint8ClampedArray(len);
  for (let p = 0; p < len; p++) {
    const i = p * 4;
    const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    const stretched = ((lum - low) * stretchGain - 128) * 1.18 + 128;
    gray[p] = Math.max(0, Math.min(255, stretched));
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      let val = gray[p];
      if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        const blur =
          (gray[p - width] + gray[p + width] + gray[p - 1] + gray[p + 1]) * 0.25;
        val = Math.max(0, Math.min(255, val + 0.45 * (val - blur)));
      }
      const i = p * 4;
      rgba[i] = val;
      rgba[i + 1] = val;
      rgba[i + 2] = val;
    }
  }
}
