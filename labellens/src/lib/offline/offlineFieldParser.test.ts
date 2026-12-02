import { describe, it, expect } from "vitest";
import {
  buildPanelSpatialRecord,
  clusterLinesIntoTableRows,
  detectNutritionTableBox,
  extractFieldsFromSpatialOcr,
  isGarbledOcrText,
  isValidBatchCode,
} from "./rapidFieldParser";
import {
  buildRapidCharTable,
  decodeCtcPredictions,
  enhanceDotMatrixInPlace,
  extractDbNetBoxes,
  findHorizontalInkBounds,
} from "./rapidOcrPostProcess";
import { runRapidOcrOnRaster, type ImageRasterAdapter } from "./rapidOcrCore";
import { runLegalMetrologyChecks } from "@/core/rules/legalMetrologyOffline";
import { evaluateAntiCounterfeit, DEFAULT_MASTER_TEMPLATES } from "@/core/antiCounterfeit";

describe("rapidFieldParser — universal 2D spatial parsing & all 5 defect classes", () => {
  it("DEFECT 1 & 3: pairs stacked horizontal dot-matrix white box values 1-to-1 and masks Nutrition Table % RDA (4.36) and servings (2)", () => {
    // Left half: horizontal white box with printed labels on left & faint dot-matrix stamps on right
    // Right half: Nutrition Table with % RDA 4.36 and NO. OF SERVES 2
    const fullPackRec = buildPanelSpatialRecord("full_pack", 1200, 900, [
      { text: "Good Day", confidence: 0.94, bbox: { x0: 40, y0: 40, x1: 300, y1: 110 } },
      { text: "Butter Cookies", confidence: 0.92, bbox: { x0: 40, y0: 118, x1: 360, y1: 165 } },
      { text: "NET WT: 1 kg (200 g x 5 Units)", confidence: 0.91, bbox: { x0: 40, y0: 190, x1: 420, y1: 230 } },
      { text: "FSSAI Lic. No. 10015043001129", confidence: 0.93, bbox: { x0: 40, y0: 250, x1: 440, y1: 285 } },
      // Left column statutory labels
      { text: "MRP", confidence: 0.93, bbox: { x0: 60, y0: 360, x1: 140, y1: 395 } },
      { text: "BATCH NO.:", confidence: 0.92, bbox: { x0: 60, y0: 420, x1: 220, y1: 455 } },
      { text: "PACKED ON:", confidence: 0.91, bbox: { x0: 60, y0: 480, x1: 230, y1: 515 } },
      { text: "USE BY:", confidence: 0.92, bbox: { x0: 60, y0: 540, x1: 190, y1: 575 } },
      { text: "(Inclusive of all taxes)", confidence: 0.88, bbox: { x0: 60, y0: 590, x1: 340, y1: 620 } },
      // Adjacent right column recovered by Pass 2 dot-matrix enhancement
      { text: "180.00", confidence: 0.87, bbox: { x0: 270, y0: 362, x1: 395, y1: 396 }, fromDotMatrixPass: true },
      { text: "S7MD26K", confidence: 0.85, bbox: { x0: 270, y0: 422, x1: 415, y1: 456 }, fromDotMatrixPass: true },
      { text: "24/08/26", confidence: 0.88, bbox: { x0: 270, y0: 482, x1: 410, y1: 516 }, fromDotMatrixPass: true },
      { text: "23/12/26", confidence: 0.86, bbox: { x0: 270, y0: 542, x1: 410, y1: 576 }, fromDotMatrixPass: true },
      // Nutrition Table on right half (must be masked!)
      { text: "NUTRITIONAL INFORMATION", confidence: 0.93, bbox: { x0: 640, y0: 280, x1: 1080, y1: 320 } },
      { text: "NO. OF SERVES PER PACK:", confidence: 0.9, bbox: { x0: 640, y0: 335, x1: 960, y1: 368 } },
      { text: "2", confidence: 0.94, bbox: { x0: 980, y0: 336, x1: 1020, y1: 368 } },
      { text: "Energy", confidence: 0.92, bbox: { x0: 640, y0: 390, x1: 760, y1: 424 } },
      { text: "490 kcal", confidence: 0.91, bbox: { x0: 820, y0: 390, x1: 940, y1: 424 } },
      { text: "% RDA 4.36", confidence: 0.9, bbox: { x0: 980, y0: 390, x1: 1120, y1: 424 } },
      { text: "Total Sugars", confidence: 0.9, bbox: { x0: 640, y0: 445, x1: 810, y1: 478 } },
      { text: "21.5 g", confidence: 0.91, bbox: { x0: 820, y0: 445, x1: 920, y1: 478 } },
    ]);

    const nutMask = detectNutritionTableBox(fullPackRec);
    expect(nutMask).not.toBeNull();
    expect(nutMask!.x0).toBeGreaterThan(550);

    const parsed = extractFieldsFromSpatialOcr("", 85, { panelRecords: [fullPackRec] });
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("mrp")?.value).toBe("₹180.00 (incl. of all taxes)");
    expect(byKey.get("mrp")?.value).not.toContain("4.36");
    expect(byKey.get("batch_number")?.value).toBe("S7MD26K");
    expect(byKey.get("date_of_manufacture")?.value).toBe("24/08/26");
    expect(byKey.get("best_before")?.value).toBe("23/12/26");
    expect(byKey.get("net_quantity")?.value).toBe("1 kg");
    expect(byKey.get("net_quantity")?.value).not.toBe("2");
    expect(byKey.get("fssai_license")?.value).toBe("10015043001129");

    // DEFECT 5: Tight per-line bounding boxes (<= 10% image height for single-value fields)
    for (const key of ["mrp", "batch_number", "date_of_manufacture", "best_before", "net_quantity"]) {
      const box = byKey.get(key)?.bounding_box;
      expect(box).toBeDefined();
      expect(box!.every((n) => n >= 0 && n <= 1000)).toBe(true);
      expect(box![2] - box![0]).toBeLessThanOrEqual(100);
    }
  });

  it("DEFECT 3 (no MRP present): never grabs % RDA (4.36) as mrp or serving count (2) as net_quantity", () => {
    const nutOnlyRec = buildPanelSpatialRecord("nutrition", 1000, 1000, [
      { text: "NUTRITIONAL INFORMATION", confidence: 0.92, bbox: { x0: 60, y0: 60, x1: 620, y1: 110 } },
      { text: "NO. OF SERVES PER PACK: 2", confidence: 0.91, bbox: { x0: 60, y0: 130, x1: 520, y1: 170 } },
      { text: "Energy 490 kcal", confidence: 0.91, bbox: { x0: 60, y0: 200, x1: 350, y1: 240 } },
      { text: "% RDA 4.36", confidence: 0.93, bbox: { x0: 560, y0: 200, x1: 760, y1: 240 } },
      { text: "Total Sugars 2.1 g", confidence: 0.91, bbox: { x0: 60, y0: 260, x1: 380, y1: 300 } },
    ]);

    const parsed = extractFieldsFromSpatialOcr("", 90, { panelRecords: [nutOnlyRec] });
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("mrp")?.value).toBeNull();
    expect(byKey.get("net_quantity")?.value).toBeNull();
  });

  it("DEFECT 2: extracts 90°/270°-rotated vertical statutory strips & passes 8/8 LM + Anti-Counterfeit", () => {
    const frontRec = buildPanelSpatialRecord("front", 1000, 1200, [
      { text: "Company A A pe Ekg 04", confidence: 0.35, bbox: { x0: 100, y0: 40, x1: 600, y1: 80 } },
      { text: "! FINEST POTATOES", confidence: 0.65, bbox: { x0: 200, y0: 95, x1: 700, y1: 140 } },
      { text: "Lay's", confidence: 0.94, bbox: { x0: 220, y0: 180, x1: 720, y1: 360 } },
      { text: "American Style Cream & Onion", confidence: 0.91, bbox: { x0: 160, y0: 380, x1: 860, y1: 470 } },
      { text: "NET WEIGHT: 58 g", confidence: 0.92, bbox: { x0: 80, y0: 1020, x1: 340, y1: 1080 } },
    ]);

    const ingRec = buildPanelSpatialRecord("ingredients", 1000, 1000, [
      { text: "INGREDIENTS: Potato (83%), Edible Vegetable Oil (Palmolein), Seasoning.", confidence: 0.9, bbox: { x0: 40, y0: 100, x1: 900, y1: 180 } },
      { text: "match the symbol ◊ or # with the last character of batch number where ◊ denotes Palmolein", confidence: 0.88, bbox: { x0: 40, y0: 210, x1: 920, y1: 270 } },
      { text: "N1: Lic. No. 10012063000110 N3: Lic. No. 10012031000120 N5: Lic. No. 10326999000108", confidence: 0.91, bbox: { x0: 40, y0: 320, x1: 920, y1: 380 } },
    ]);

    const nutRec = buildPanelSpatialRecord("nutrition", 1000, 1000, [
      { text: "NO. OF SERVES PER PACK: 2", confidence: 0.89, bbox: { x0: 40, y0: 50, x1: 520, y1: 90 } },
      { text: "SERVE SIZE 20g", confidence: 0.9, bbox: { x0: 40, y0: 100, x1: 360, y1: 140 } },
      { text: "Energy", confidence: 0.91, bbox: { x0: 40, y0: 180, x1: 200, y1: 220 } },
      { text: "537 kcal", confidence: 0.9, bbox: { x0: 420, y0: 180, x1: 580, y1: 220 } },
      { text: "Carbohydrate", confidence: 0.89, bbox: { x0: 40, y0: 240, x1: 260, y1: 280 } },
      { text: "53 g", confidence: 0.9, bbox: { x0: 420, y0: 240, x1: 550, y1: 280 } },
      { text: "Total Sugars", confidence: 0.9, bbox: { x0: 40, y0: 300, x1: 250, y1: 340 } },
      { text: "2.1 g", confidence: 0.92, bbox: { x0: 420, y0: 300, x1: 550, y1: 340 } },
      { text: "MRP ? 25/- (INCL. OF ALL TAXES)", confidence: 0.89, bbox: { x0: 850, y0: 100, x1: 910, y1: 540 }, isRotatedStrip: true },
      { text: "UNIT SALE PRICE 0.43 PER g", confidence: 0.87, bbox: { x0: 915, y0: 100, x1: 965, y1: 520 }, isRotatedStrip: true },
    ]);

    const declRec = buildPanelSpatialRecord("declaration", 1000, 1200, [
      { text: "Marketed by PEPSICO INDIA HOLDINGS PVT. LTD., GURUGRAM - 122002, HARYANA, INDIA", confidence: 0.9, bbox: { x0: 40, y0: 80, x1: 780, y1: 140 } },
      { text: "Mkt. Lic. No. 10014064000435", confidence: 0.93, bbox: { x0: 40, y0: 180, x1: 520, y1: 225 } },
      { text: "CALL US AT 1800 22 4020", confidence: 0.9, bbox: { x0: 40, y0: 250, x1: 480, y1: 290 } },
      { text: "PKD & B. NO.", confidence: 0.85, bbox: { x0: 840, y0: 120, x1: 890, y1: 360 }, isRotatedStrip: true },
      { text: "27/09/26", confidence: 0.86, bbox: { x0: 895, y0: 120, x1: 935, y1: 300 }, isRotatedStrip: true },
      { text: "24/01/27", confidence: 0.85, bbox: { x0: 938, y0: 120, x1: 978, y1: 300 }, isRotatedStrip: true },
      { text: "2.9/N3 270926◊", confidence: 0.84, bbox: { x0: 938, y0: 320, x1: 978, y1: 620 }, isRotatedStrip: true },
    ]);

    const nutRows = clusterLinesIntoTableRows(nutRec.lines);
    expect(nutRows.some((r) => r.rowText.includes("Total Sugars 2.1 g"))).toBe(true);

    const parsed = extractFieldsFromSpatialOcr("", 78, {
      barcode: "8901491101813",
      panelRecords: [frontRec, ingRec, nutRec, declRec],
    });
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("brand")?.value).toBe("Lay's");
    expect(byKey.get("product_name")?.value).toContain("American Style Cream & Onion");
    expect(byKey.get("fssai_license")?.value).toBe("10014064000435");
    expect(byKey.get("unit_fssai_license_n3")?.value).toBe("10012031000120");
    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926◊");
    expect(byKey.get("net_quantity")?.value).toBe("58 g");
    expect(byKey.get("mrp")?.value).toBe("₹25 (incl. of all taxes)");
    expect(byKey.get("unit_sale_price")?.value).toBe("₹0.43 per g");
    expect(byKey.get("date_of_manufacture")?.value).toBe("27/09/26");
    expect(byKey.get("best_before")?.value).toBe("24/01/27");

    const lmReport = runLegalMetrologyChecks(
      parsed.fields.map((f) => ({
        key: f.key,
        value: f.value,
        unit: f.unit,
        confidence: f.confidence,
        status: f.status,
      }))
    );
    expect(lmReport.summary.passed).toBe(8);
    expect(lmReport.summary.failed).toBe(0);

    const ac = evaluateAntiCounterfeit(
      parsed.fields,
      { barcode: "8901491101813" },
      DEFAULT_MASTER_TEMPLATES
    );
    expect(ac.verdict).toBe("AUTHENTIC");
    expect(ac.authenticity_score).toBe(1);
    expect(ac.flags).toHaveLength(0);
  });

  it("DEFECT 4: prefers non-plant corporate Central FSSAI over N1-N9 plant licenses", () => {
    const raw = `
--- INGREDIENTS ---
For Manufacturer's Lic. No., see first character of batch no.
N1: Lic. No. 10012063000110
N2: Lic. No. 10013051000220
N3: Lic. No. 10012031000120
N5: Lic. No. 10326999000108
N9: Lic. No. 10018011000999

--- DECLARATION ---
Marketed by: ACME CONSUMER FOODS PVT. LTD.
Mkt. Lic. No. 10014O64000435
B.NO. 2.9/N3 270926◊
`;
    const parsed = extractFieldsFromSpatialOcr(raw, 85);
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("fssai_license")?.value).toBe("10014064000435");
    expect(byKey.get("unit_fssai_license_n3")?.value).toBe("10012031000120");
    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926◊");
  });

  it("rejects English prose in batch_number and prevents giant >10% bounding boxes", () => {
    expect(isGarbledOcrText("Company A A pe Ekg 04")).toBe(true);
    expect(isGarbledOcrText("! FINEST POTATOES \" |")).toBe(true);
    expect(isValidBatchCode("number where denotes")).toBe(false);
    expect(isValidBatchCode("180.00")).toBe(false);
    expect(isValidBatchCode("27/09/26")).toBe(false);
    expect(isValidBatchCode("S7MD26K")).toBe(true);
    expect(isValidBatchCode("2.9/N3 270926◊")).toBe(true);

    // Even if OCR returns two lines containing "180.00" far apart vertically, bounding box stays <= 10% height
    const declRec = buildPanelSpatialRecord("declaration", 1000, 1000, [
      { text: "MRP ₹ 180.00", confidence: 0.94, bbox: { x0: 50, y0: 100, x1: 280, y1: 140 } },
      { text: "Call 180.00 toll free", confidence: 0.6, bbox: { x0: 50, y0: 820, x1: 350, y1: 860 } },
    ]);
    const parsed = extractFieldsFromSpatialOcr("", 85, { panelRecords: [declRec] });
    const mrpBox = parsed.fields.find((f) => f.key === "mrp")?.bounding_box;
    expect(mrpBox).toBeDefined();
    expect(mrpBox![2] - mrpBox![0]).toBeLessThanOrEqual(100);
  });
});

describe("rapidOcrPostProcess & rapidOcrCore — dot-matrix CV, DBNet, CTC, Pass 2 Case A & Case B", () => {
  it("dot-matrix morphological bridging snaps faint light-grey dots (lum 195) on white (245) to dark strokes", () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    // White background (245)
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 245;
      rgba[i * 4 + 1] = 245;
      rgba[i * 4 + 2] = 245;
      rgba[i * 4 + 3] = 255;
    }
    // Faint light-grey dot-matrix strokes (195) separated by 1px white gaps
    for (const [dx, dy] of [
      [5, 6],
      [7, 6],
      [5, 8],
      [7, 8],
      [5, 10],
      [7, 10],
    ]) {
      const idx = (dy * w + dx) * 4;
      rgba[idx] = 195;
      rgba[idx + 1] = 195;
      rgba[idx + 2] = 195;
    }

    enhanceDotMatrixInPlace(rgba, w, h);

    // Bridge pixel at (6,8) must darken significantly (<= 80) via cross min-filter after percentile stretch
    expect(rgba[(8 * w + 6) * 4]).toBeLessThanOrEqual(80);
    // Background far away stays white (255)
    expect(rgba[(1 * w + 1) * 4]).toBe(255);

    const bounds = findHorizontalInkBounds(rgba, w, h);
    expect(bounds).not.toBeNull();
    expect(bounds!.x0).toBeLessThanOrEqual(4);
    expect(bounds!.x1).toBeGreaterThanOrEqual(9);
  });

  it("flags vertical strips (height > width * 1.35) and decodes RapidOCR 97-class CTC sequences", () => {
    const mapW = 64;
    const mapH = 64;
    const prob = new Float32Array(mapW * mapH);
    for (let y = 10; y < 50; y++) {
      for (let x = 55; x <= 58; x++) {
        prob[y * mapW + x] = 0.92;
      }
    }
    const boxes = extractDbNetBoxes(prob, mapW, mapH, 640, 640);
    expect(boxes.length).toBe(1);
    expect(boxes[0].isVerticalStrip).toBe(true);

    const charTable = buildRapidCharTable("0\n1\n2\nA\nB\n", 7);
    const seqLen = 5;
    const nc = 7;
    const probs = new Float32Array(seqLen * nc);
    [4, 4, 0, 5, 3].forEach((id, s) => {
      probs[s * nc + id] = 0.91;
    });
    const decoded = decodeCtcPredictions(probs, seqLen, nc, charTable);
    expect(decoded.text).toBe("AB2");
    expect(decoded.confidence).toBeCloseTo(0.91, 3);
  });

  it("runs Pass 2 Case A (dot-matrix ROI) & Case B (rotated 270°/90° margin recovery)", async () => {
    const marginCalls: Array<{ cropX: number; cropW: number; rotateDeg: 90 | 270 }> = [];
    const subRegionCalls: number[] = [];
    const chars = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "/", ".", "M", "R", "P", "U", "S", "E", "B", "Y", ":"];
    const charTable = buildRapidCharTable(chars.join("\n"), chars.length + 2);
    const numClasses = charTable.length;

    const encodeCtc = (str: string) => {
      const seqLen = str.length * 2;
      const data = new Float32Array(seqLen * numClasses);
      for (let i = 0; i < str.length; i++) {
        const idx = charTable.indexOf(str[i]);
        const s = i * 2;
        data[s * numClasses + (idx >= 0 ? idx : 0)] = 0.95;
        data[(s + 1) * numClasses + 0] = 0.95;
      }
      return { data, dims: [1, seqLen, numClasses] };
    };

    const makeProbMap = (w: number, h: number, x0: number, y0: number, x1: number, y1: number) => {
      const arr = new Float32Array(w * h);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          arr[y * w + x] = 0.92;
        }
      }
      return arr;
    };

    let detCall = 0;
    let recCall = 0;

    const fakeOrt = {
      Tensor: class {
        dims: number[];
        data: Float32Array;
        constructor(_type: string, data: Float32Array, dims: number[]) {
          this.data = data;
          this.dims = dims;
        }
        dispose() {}
      },
    } as any;

    const fakeDetSession = {
      inputNames: ["x"],
      outputNames: ["sigmoid_0.tmp_0"],
      async run(inputs: Record<string, { dims: number[] }>) {
        detCall++;
        const [, , h, w] = inputs.x.dims;
        // detCall 1: Pass 1 anchor ("MRP")
        // detCall 2: Pass 2 Case A dot-matrix ROI ("180.00")
        // detCall 5: Pass 2 Case B right margin 270° ("USE BY: 24/01/27")
        const data =
          detCall === 1
            ? makeProbMap(w, h, 10, 10, 40, 22)
            : detCall === 2
              ? makeProbMap(w, h, 10, 10, 80, 24)
              : detCall === 5
                ? makeProbMap(w, h, 20, 15, 160, 32)
                : new Float32Array(w * h);
        return {
          "sigmoid_0.tmp_0": { data, dims: [1, 1, h, w], dispose() {} },
        };
      },
    } as any;

    const fakeClsSession = {
      inputNames: ["x"],
      outputNames: ["save_infer_model/scale_0.tmp_1"],
      async run() {
        return {
          "save_infer_model/scale_0.tmp_1": {
            data: new Float32Array([0.99, 0.01]),
            dims: [1, 2],
            dispose() {},
          },
        };
      },
    } as any;

    const fakeRecSession = {
      inputNames: ["x"],
      outputNames: ["softmax_2.tmp_0"],
      async run() {
        recCall++;
        const payload =
          recCall === 1
            ? encodeCtc("MRP")
            : recCall === 2
              ? encodeCtc("180.00")
              : encodeCtc("USE BY: 24/01/27");
        return {
          "softmax_2.tmp_0": { ...payload, dispose() {} },
        };
      },
    } as any;

    const adapter: ImageRasterAdapter = {
      origWidth: 1000,
      origHeight: 1200,
      async renderScaledDet(detW, detH) {
        return { rgba: new Uint8ClampedArray(detW * detH * 4), width: detW, height: detH };
      },
      async renderSubRegion(_cx, _cy, _cw, _ch, targetW, targetH) {
        subRegionCalls.push(targetW);
        return { rgba: new Uint8ClampedArray(targetW * targetH * 4), width: targetW, height: targetH };
      },
      async renderMarginRotated(cropX, _cropY, cropW, _cropH, targetDetW, targetDetH, rotateDeg) {
        marginCalls.push({ cropX, cropW, rotateDeg });
        return { rgba: new Uint8ClampedArray(targetDetW * targetDetH * 4), width: targetDetW, height: targetDetH };
      },
      async renderRecCrop(req) {
        return {
          rgba: new Uint8ClampedArray(120 * req.targetHeight * 4),
          contentWidth: 120,
          tensorWidth: 120,
          height: req.targetHeight,
        };
      },
    };

    const res = await runRapidOcrOnRaster({
      ort: fakeOrt,
      detSession: fakeDetSession,
      clsSession: fakeClsSession,
      recSession: fakeRecSession,
      charTable,
      adapter,
      panel: "declaration",
      dbPanel: "declaration",
    });

    expect(subRegionCalls.length).toBeGreaterThanOrEqual(1);
    expect(res.lines.some((l) => l.fromDotMatrixPass && l.text === "180.00")).toBe(true);
    expect(marginCalls).toEqual([
      { cropX: 0, cropW: 380, rotateDeg: 270 },
      { cropX: 0, cropW: 380, rotateDeg: 90 },
      { cropX: 620, cropW: 380, rotateDeg: 270 },
      { cropX: 620, cropW: 380, rotateDeg: 90 },
    ]);
    expect(res.lines.some((l) => l.isRotatedStrip && l.text.includes("24/01/27"))).toBe(true);
  });
});
