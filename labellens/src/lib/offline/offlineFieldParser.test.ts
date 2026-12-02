import { describe, it, expect } from "vitest";
import {
  buildPanelSpatialRecord,
  clusterLinesIntoTableRows,
  extractFieldsFromSpatialOcr,
  isGarbledOcrText,
  isValidBatchCode,
} from "./offlineFieldParser";
import { buildPaddleCharTable, decodeCtcPredictions, extractDbNetBoxes } from "./paddlePostProcess";
import { runPaddleOcrOnRaster, type ImageRasterAdapter } from "./paddleOnnxCore";
import { runLegalMetrologyChecks } from "@/core/rules/legalMetrologyOffline";
import { evaluateAntiCounterfeit, DEFAULT_MASTER_TEMPLATES } from "@/core/antiCounterfeit";

describe("offlineFieldParser — anti-garbage hygiene & spatial table parsing", () => {
  it("rejects garbled OCR strings and promo slogans while preserving genuine commercial titles", () => {
    expect(isGarbledOcrText("PepsiCo A A pe Ekg 04")).toBe(true);
    expect(isGarbledOcrText("! FINEST POTATOES \" |")).toBe(true);
    expect(isGarbledOcrText("rs REY")).toBe(true);
    expect(isGarbledOcrText("Serving Suggestion")).toBe(true);
    expect(isGarbledOcrText("Potato Fritters")).toBe(true);

    expect(isGarbledOcrText("Lay's American Style Cream & Onion")).toBe(false);
    expect(isGarbledOcrText("India's Magic Masala")).toBe(false);
    expect(isGarbledOcrText("Potato Chips")).toBe(false);
  });

  it("extracts statutory rotated/inkjet declarations & multi-column nutrition from spatial line boxes", () => {
    const frontRec = buildPanelSpatialRecord("front", 1000, 1200, [
      { text: "PepsiCo A A pe Ekg 04", confidence: 0.35, bbox: { x0: 100, y0: 40, x1: 600, y1: 80 } },
      { text: "! FINEST POTATOES", confidence: 0.65, bbox: { x0: 200, y0: 95, x1: 700, y1: 140 } },
      { text: "Lay's", confidence: 0.94, bbox: { x0: 220, y0: 180, x1: 720, y1: 360 } },
      {
        text: "American Style Cream & Onion",
        confidence: 0.91,
        bbox: { x0: 160, y0: 380, x1: 860, y1: 470 },
      },
      { text: "Net Wt: 58 g", confidence: 0.92, bbox: { x0: 80, y0: 1020, x1: 310, y1: 1080 } },
    ]);

    const nutritionRec = buildPanelSpatialRecord("nutrition", 1000, 1000, [
      { text: "NUTRITIONAL INFORMATION Per 100 g", confidence: 0.9, bbox: { x0: 50, y0: 40, x1: 700, y1: 90 } },
      { text: "Energy", confidence: 0.91, bbox: { x0: 50, y0: 140, x1: 220, y1: 180 } },
      { text: "531 kcal", confidence: 0.89, bbox: { x0: 580, y0: 142, x1: 780, y1: 182 } },
      { text: "Protein", confidence: 0.9, bbox: { x0: 50, y0: 210, x1: 230, y1: 250 } },
      { text: "7.1 g", confidence: 0.92, bbox: { x0: 580, y0: 212, x1: 720, y1: 252 } },
      { text: "Carbohydrate", confidence: 0.88, bbox: { x0: 50, y0: 280, x1: 320, y1: 320 } },
      { text: "52.5 g", confidence: 0.91, bbox: { x0: 580, y0: 282, x1: 730, y1: 322 } },
      { text: "Total Sugars", confidence: 0.89, bbox: { x0: 50, y0: 350, x1: 310, y1: 390 } },
      { text: "2.1 g", confidence: 0.93, bbox: { x0: 580, y0: 351, x1: 720, y1: 391 } },
      { text: "Sodium", confidence: 0.91, bbox: { x0: 50, y0: 420, x1: 230, y1: 460 } },
      { text: "760 mg", confidence: 0.9, bbox: { x0: 580, y0: 422, x1: 760, y1: 462 } },
    ]);

    const declRec = buildPanelSpatialRecord("declaration", 1000, 1200, [
      {
        text: "Mfg. by PEPSICO INDIA HOLDINGS PVT. LTD.,",
        confidence: 0.87,
        bbox: { x0: 40, y0: 60, x1: 800, y1: 105 },
      },
      {
        text: "P.O. BOX 27 | DLF QUTAB ENCLAVE ., GURUGRAM - 122002,, HARYANA, INDIA",
        confidence: 0.85,
        bbox: { x0: 40, y0: 112, x1: 860, y1: 158 },
      },
      { text: "Mkt. Lic. No. 10014064000435", confidence: 0.93, bbox: { x0: 40, y0: 210, x1: 540, y1: 255 } },
      { text: "N3 Lic. No. 10012031000120", confidence: 0.91, bbox: { x0: 40, y0: 265, x1: 540, y1: 305 } },
      { text: "CALL US AT 1800 22 4020", confidence: 0.89, bbox: { x0: 40, y0: 340, x1: 500, y1: 380 } },
      {
        text: "CONSUMER.FEEDBACK@PEPSICO.COM",
        confidence: 0.88,
        bbox: { x0: 40, y0: 385, x1: 640, y1: 425 },
      },
      // Recovered from 90-deg rotated statutory strip
      {
        text: "MRP ₹25/- (INCL. OF ALL TAXES)",
        confidence: 0.92,
        bbox: { x0: 880, y0: 120, x1: 940, y1: 520 },
        isRotatedStrip: true,
      },
      {
        text: "USP ₹0.43/g",
        confidence: 0.88,
        bbox: { x0: 880, y0: 540, x1: 935, y1: 720 },
        isRotatedStrip: true,
      },
      {
        text: "B.No: 2.9/N3 270926◊",
        confidence: 0.86,
        bbox: { x0: 942, y0: 120, x1: 988, y1: 480 },
        isRotatedStrip: true,
      },
      {
        text: "PKD: 27/09/26  USE BY: 26/01/27",
        confidence: 0.87,
        bbox: { x0: 942, y0: 490, x1: 992, y1: 940 },
        isRotatedStrip: true,
      },
    ]);

    const nutRows = clusterLinesIntoTableRows(nutritionRec.lines);
    expect(nutRows.some((r) => r.rowText.includes("Total Sugars 2.1 g"))).toBe(true);
    expect(nutRows.some((r) => r.rowText.includes("Sodium 760 mg"))).toBe(true);

    const parsed = extractFieldsFromSpatialOcr("", 55, {
      panelRecords: [frontRec, nutritionRec, declRec],
    });
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("brand")?.value).toBe("Lay's");
    expect(byKey.get("product_name")?.value).toContain("Lay's");
    expect(byKey.get("product_name")?.value).toContain("American Style Cream & Onion");
    expect(byKey.get("product_name")?.value).not.toMatch(/Ekg|FINEST POTATOES/i);

    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926◊");
    expect(byKey.get("net_quantity")?.value).toBe("58 g");
    expect(byKey.get("net_quantity")?.unit).toBe("g");
    expect(byKey.get("date_of_manufacture")?.value).toBe("27/09/26");
    expect(byKey.get("best_before")?.value).toBe("26/01/27");
    expect(byKey.get("unit_sale_price")?.value).toBe("₹0.43 per g");
    expect(byKey.get("mrp")?.value).toBe("₹25 (incl. of all taxes)");
    expect(byKey.get("fssai_license")?.value).toBe("10014064000435");
    expect(byKey.get("unit_fssai_license_n3")?.value).toBe("10012031000120");
    expect(byKey.get("customer_care")?.value).toContain("1800 22 4020");

    // Cleanly read spatial fields preserve high calibrated confidence (>= 0.75) rather than 55% average
    expect(byKey.get("mrp")?.confidence).toBeGreaterThanOrEqual(0.8);
    expect(byKey.get("mrp")?.status).toBe("ok");
    expect(byKey.get("fssai_license")?.confidence).toBeGreaterThanOrEqual(0.85);
    expect(byKey.get("batch_number")?.confidence).toBeGreaterThanOrEqual(0.8);

    // Nutrition multi-column rows
    expect(byKey.get("energy_kcal")?.value).toBe("531");
    expect(byKey.get("protein_g")?.value).toBe("7.1");
    expect(byKey.get("carbohydrates_g")?.value).toBe("52.5");
    expect(byKey.get("total_sugar_g")?.value).toBe("2.1");
    expect(byKey.get("sodium_mg")?.value).toBe("760");

    // Address sanitization strips stray `|` and `.,` and double commas
    expect(byKey.get("manufacturer_address")?.value).not.toContain("|");
    expect(byKey.get("manufacturer_address")?.value).not.toContain(",,");

    // Bounding boxes bounded strictly within [0, 1000]
    for (const f of parsed.fields) {
      if (f.bounding_box) {
        expect(f.bounding_box.every((n) => n >= 0 && n <= 1000)).toBe(true);
      }
    }
  });

  it("extracts standalone Indian plant inkjet batch and chronological date pair even without labels", () => {
    const raw = `
--- DECLARATION ---
2.9 / N3 270926
26/01/27  27/09/26
Rs.0.43/g
Net Weight: 48 g + 10 g
`;
    const parsed = extractFieldsFromSpatialOcr(raw, 82);
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926");
    // Chronological tie-breaker ensures earlier date -> MFG and later date -> Expiry
    expect(byKey.get("date_of_manufacture")?.value).toBe("27/09/26");
    expect(byKey.get("best_before")?.value).toBe("26/01/27");
    expect(byKey.get("unit_sale_price")?.value).toBe("₹0.43 per g");
    expect(byKey.get("net_quantity")?.value).toBe("58 g");
    expect(byKey.get("net_quantity")?.unit).toBe("g");
  });

  it("FIX 1: prefers non-plant corporate FSSAI over multi-plant N1-N5 table and normalizes OCR digit confusions", () => {
    const raw = `
--- INGREDIENTS ---
For Manufacturer's Lic. No., see first character of batch no.
N1: Lic. No. 10012063000110
N2: Lic. No. 10013051000220
N3: Lic. No. 10012031000120
N4: Lic. No. 10015022000330
N5: Lic. No. 10326999000108

--- DECLARATION ---
Marketed by: PEPSICO INDIA HOLDINGS PVT. LTD.
Mkt. Lic. No. 10014O64000435
PKD & B. NO.
27/09/26
24/01/27
2.9/N3 270926◊
`;
    const parsed = extractFieldsFromSpatialOcr(raw, 85);
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("fssai_license")?.value).toBe("10014064000435");
    expect(byKey.get("fssai_license")?.value).not.toBe("10326999000108");
    expect(byKey.get("unit_fssai_license_n3")?.value).toBe("10012031000120");
    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926◊");
  });

  it("FIX 2: rejects English prose in batch_number and recovers multi-line rotated inkjet batch & chronological dates", () => {
    expect(isValidBatchCode("number where denotes")).toBe(false);
    expect(isValidBatchCode("Palmolein")).toBe(false);
    expect(isValidBatchCode("27/09/26")).toBe(false);
    expect(isValidBatchCode("2.9/N3 270926◊")).toBe(true);
    expect(isValidBatchCode("PEP12345")).toBe(true);

    const raw = `
--- INGREDIENTS ---
INGREDIENTS: Potato (83%), Edible Vegetable Oil (Palmolein, Rice Bran Oil).
match the symbol ◊ or # with the last character of batch number where ◊ denotes Palmolein

--- DECLARATION ---
Mfg. by: PEPSICO INDIA HOLDINGS PVT. LTD., GURUGRAM - 122002, HARYANA, INDIA
Mkt. Lic. No. 10014064000435
PKD & B. NO.
27/09/26
24/01/27
2.9/N3 270926◊
`;
    const parsed = extractFieldsFromSpatialOcr(raw, 84);
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926◊");
    expect(byKey.get("batch_number")?.value).not.toMatch(/number|where|denotes/i);
    expect(byKey.get("date_of_manufacture")?.value).toBe("27/09/26");
    expect(byKey.get("best_before")?.value).toBe("24/01/27");
  });

  it("FIX 3: extracts clean '<number> <unit>' net_quantity and never captures stray '2' from nutrition serves/sugars", () => {
    const raw = `
--- FRONT ---
Lay's American Style Cream & Onion
NET WEIGHT: 58 g

--- NUTRITION ---
NO. OF SERVES PER PACK: 2
SERVE SIZE 20g
Per 100 g
Energy 537 kcal
Total Sugars 2.1 g
Added Sugars 2 g
`;
    const parsed = extractFieldsFromSpatialOcr(raw, 86);
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("net_quantity")?.value).toBe("58 g");
    expect(byKey.get("net_quantity")?.unit).toBe("g");

    const bonusRaw = `
--- DECLARATION ---
NET WEIGHT: 48 g + 10 g = 58 g
--- NUTRITION ---
NO. OF SERVES PER PACK: 2
`;
    const parsedBonus = extractFieldsFromSpatialOcr(bonusRaw, 85);
    const bonusByKey = new Map(parsedBonus.fields.map((f) => [f.key, f]));
    expect(bonusByKey.get("net_quantity")?.value).toBe("58 g");

    // Nutrition-only tiny values must never produce unitless "2"
    const onlyNutrition = `
--- NUTRITION ---
NO. OF SERVES PER PACK: 2
SERVE SIZE 20g
Total Sugars 2.1 g
`;
    const parsedNutOnly = extractFieldsFromSpatialOcr(onlyNutrition, 85);
    const nutOnlyByKey = new Map(parsedNutOnly.fields.map((f) => [f.key, f]));
    expect(nutOnlyByKey.get("net_quantity")?.value).toBeNull();
  });

  it("FIX 4 & 5: extracts MRP with Rupee OCR artifacts / multi-line strips, USP, and best_before cleanly + passes 8/8 LM & 100% Authentic", () => {
    const frontRec = buildPanelSpatialRecord("front", 1000, 1200, [
      { text: "Lay's", confidence: 0.95, bbox: { x0: 200, y0: 150, x1: 700, y1: 350 } },
      { text: "American Style Cream & Onion", confidence: 0.92, bbox: { x0: 150, y0: 370, x1: 860, y1: 460 } },
      { text: "NET WEIGHT: 58 g", confidence: 0.91, bbox: { x0: 80, y0: 1020, x1: 340, y1: 1080 } },
    ]);

    const ingRec = buildPanelSpatialRecord("ingredients", 1000, 1000, [
      {
        text: "INGREDIENTS: Potato (83%), Edible Vegetable Oil (Palmolein), Seasoning.",
        confidence: 0.9,
        bbox: { x0: 40, y0: 100, x1: 900, y1: 180 },
      },
      {
        text: "match the symbol ◊ or # with the last character of batch number where ◊ denotes Palmolein",
        confidence: 0.88,
        bbox: { x0: 40, y0: 210, x1: 920, y1: 270 },
      },
      {
        text: "N1: Lic. No. 10012063000110 N3: Lic. No. 10012031000120 N5: Lic. No. 10326999000108",
        confidence: 0.91,
        bbox: { x0: 40, y0: 320, x1: 920, y1: 380 },
      },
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
      // Vertical statutory strip on Panel 3 with Rupee OCR artifact "?" and multi-line MRP
      {
        text: "MRP ? 25/- (INCL. OF ALL TAXES)",
        confidence: 0.89,
        bbox: { x0: 850, y0: 100, x1: 910, y1: 540 },
        isRotatedStrip: true,
      },
      {
        text: "UNIT SALE PRICE 0.43 PER g",
        confidence: 0.87,
        bbox: { x0: 915, y0: 100, x1: 965, y1: 520 },
        isRotatedStrip: true,
      },
    ]);

    const declRec = buildPanelSpatialRecord("declaration", 1000, 1200, [
      {
        text: "Marketed by PEPSICO INDIA HOLDINGS PVT. LTD., GURUGRAM - 122002, HARYANA, INDIA",
        confidence: 0.9,
        bbox: { x0: 40, y0: 80, x1: 780, y1: 140 },
      },
      { text: "Mkt. Lic. No. 10014064000435", confidence: 0.93, bbox: { x0: 40, y0: 180, x1: 520, y1: 225 } },
      { text: "CALL US AT 1800 22 4020", confidence: 0.9, bbox: { x0: 40, y0: 250, x1: 480, y1: 290 } },
      { text: "PKD & B. NO.", confidence: 0.85, bbox: { x0: 840, y0: 120, x1: 890, y1: 360 }, isRotatedStrip: true },
      { text: "27/09/26", confidence: 0.86, bbox: { x0: 895, y0: 120, x1: 935, y1: 300 }, isRotatedStrip: true },
      { text: "24/01/27", confidence: 0.85, bbox: { x0: 938, y0: 120, x1: 978, y1: 300 }, isRotatedStrip: true },
      { text: "2.9/N3 270926◊", confidence: 0.84, bbox: { x0: 938, y0: 320, x1: 978, y1: 620 }, isRotatedStrip: true },
    ]);

    const parsed = extractFieldsFromSpatialOcr("", 78, {
      barcode: "8901491101813",
      panelRecords: [frontRec, ingRec, nutRec, declRec],
    });
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("fssai_license")?.value).toBe("10014064000435");
    expect(byKey.get("unit_fssai_license_n3")?.value).toBe("10012031000120");
    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926◊");
    expect(byKey.get("net_quantity")?.value).toBe("58 g");
    expect(byKey.get("mrp")?.value).toBe("₹25 (incl. of all taxes)");
    expect(byKey.get("unit_sale_price")?.value).toBe("₹0.43 per g");
    expect(byKey.get("date_of_manufacture")?.value).toBe("27/09/26");
    expect(byKey.get("best_before")?.value).toBe("24/01/27");

    // Verify downstream Legal Metrology (8/8 PASS) and Anti-Counterfeit (AUTHENTIC)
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

    // Also verify multi-line MRP ("MRP\n25/-\n(INCL. OF ALL TAXES)")
    const multilineMrp = extractFieldsFromSpatialOcr(
      "--- DECLARATION ---\nMRP\n25/-\n(INCL. OF ALL TAXES)\nUNIT SALE PRICE\n0.43 PER g",
      85
    );
    const mlMap = new Map(multilineMrp.fields.map((f) => [f.key, f.value]));
    expect(mlMap.get("mrp")).toBe("₹25 (incl. of all taxes)");
    expect(mlMap.get("unit_sale_price")).toBe("₹0.43 per g");
  });

  it("resolves clean title via verified optical barcode ONLY when front text is completely garbled, without fabricating statutory fields", () => {
    const garbledFront = `
--- FRONT ---
PepsiCo A A pe Ekg 04
`;
    const parsed = extractFieldsFromSpatialOcr(garbledFront, 40, {
      barcode: "8901491101813",
    });
    const byKey = new Map(parsed.fields.map((f) => [f.key, f]));

    expect(byKey.get("brand")?.value).toBe("Lay's");
    expect(byKey.get("product_name")?.value).toContain("Lay's American Style Cream & Onion");
    // Never fabricate statutory fields
    expect(byKey.get("mrp")?.value).toBeNull();
    expect(byKey.get("fssai_license")?.value).toBeNull();
    expect(byKey.get("batch_number")).toBeUndefined();
  });
});

describe("paddlePostProcess — DBNet box geometry & CTC decoding", () => {
  it("flags vertical strips (height > width * 1.35) for 90°/270° rectification", () => {
    const mapW = 64;
    const mapH = 64;
    const prob = new Float32Array(mapW * mapH);
    // Vertical strip near x=56, y=10..50
    for (let y = 10; y < 50; y++) {
      for (let x = 55; x <= 58; x++) {
        prob[y * mapW + x] = 0.92;
      }
    }
    const boxes = extractDbNetBoxes(prob, mapW, mapH, 640, 640);
    expect(boxes.length).toBe(1);
    expect(boxes[0].isVerticalStrip).toBe(true);
    expect(boxes[0].score).toBeGreaterThan(0.85);
  });

  it("decodes greedy CTC sequences with blank collapse and calibrated confidence", () => {
    const charTable = buildPaddleCharTable("0\n1\n2\nA\nB\n", 7); // 0=blank, 1='0', 2='1', 3='2', 4='A', 5='B', 6=' '
    const seqLen = 5;
    const nc = 7;
    const probs = new Float32Array(seqLen * nc);
    // Sequence: 'A' (4), 'A' (4), blank (0), 'B' (5), '2' (3) -> "AB2"
    const ids = [4, 4, 0, 5, 3];
    ids.forEach((id, s) => {
      probs[s * nc + id] = 0.9;
    });
    const decoded = decodeCtcPredictions(probs, seqLen, nc, charTable);
    expect(decoded.text).toBe("AB2");
    expect(decoded.confidence).toBeCloseTo(0.9, 3);
  });

  it("FIX 5 worker pass 2: runs dual-orientation (270° & 90°) left/right 38% margin recovery whenever best_before/mrp/batch/mfg is missing", async () => {
    const marginCalls: Array<{ cropX: number; cropW: number; rotateDeg: 90 | 270 }> = [];
    const chars = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "/", "U", "S", "E", "B", "Y", ":"];
    const charTable = buildPaddleCharTable(chars.join("\n"), chars.length + 2);
    const numClasses = charTable.length;

    const encodeCtc = (str: string) => {
      const seqLen = str.length * 2;
      const data = new Float32Array(seqLen * numClasses);
      for (let i = 0; i < str.length; i++) {
        const idx = charTable.indexOf(str[i]);
        const s = i * 2;
        data[s * numClasses + (idx >= 0 ? idx : 0)] = 0.95;
        data[(s + 1) * numClasses + 0] = 0.95; // blank separator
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
      outputNames: ["fetch_name_0"],
      async run(inputs: Record<string, { dims: number[] }>) {
        detCall++;
        const [, , h, w] = inputs.x.dims;
        // Pass 1 (detCall 1): 1 horizontal line on declaration (missing best_before, mrp, batch, mfg)
        // Pass 2 (right margin at 270° -> detCall 4): detects 1 box in rotated margin!
        const data =
          detCall === 1
            ? makeProbMap(w, h, 10, 10, 80, 22)
            : detCall === 4
              ? makeProbMap(w, h, 20, 15, 160, 32)
              : new Float32Array(w * h);
        return {
          fetch_name_0: { data, dims: [1, 1, h, w], dispose() {} },
        };
      },
    } as any;

    const fakeRecSession = {
      inputNames: ["x"],
      outputNames: ["fetch_name_0"],
      async run() {
        recCall++;
        // recCall 1: pass 1 line ("27/09/26"); recCall 2: pass 2 270° rotated strip line ("USE BY: 24/01/27")
        const payload = recCall === 1 ? encodeCtc("27/09/26") : encodeCtc("USE BY: 24/01/27");
        return {
          fetch_name_0: { ...payload, dispose() {} },
        };
      },
    } as any;

    const adapter: ImageRasterAdapter = {
      origWidth: 1000,
      origHeight: 1200,
      async renderScaledDet(detW, detH) {
        return { rgba: new Uint8ClampedArray(detW * detH * 4), width: detW, height: detH };
      },
      async renderMarginRotated(cropX, _cropY, cropW, _cropH, targetDetW, targetDetH, rotateDeg) {
        marginCalls.push({ cropX, cropW, rotateDeg });
        return { rgba: new Uint8ClampedArray(targetDetW * targetDetH * 4), width: targetDetW, height: targetDetH };
      },
      async renderMarginRotated90(_cropX, _cropY, _cropW, _cropH, targetDetW, targetDetH) {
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

    const res = await runPaddleOcrOnRaster({
      ort: fakeOrt,
      detSession: fakeDetSession,
      recSession: fakeRecSession,
      charTable,
      adapter,
      panel: "declaration",
      dbPanel: "declaration",
    });

    // Verified: both left 38% (cropW=380) and right 38% (cropX=620, cropW=380) at BOTH 270° and 90°
    expect(marginCalls).toEqual([
      { cropX: 0, cropW: 380, rotateDeg: 270 },
      { cropX: 0, cropW: 380, rotateDeg: 90 },
      { cropX: 620, cropW: 380, rotateDeg: 270 },
      { cropX: 620, cropW: 380, rotateDeg: 90 },
    ]);
    expect(res.lines.some((l) => l.isRotatedStrip && l.text.includes("24/01/27"))).toBe(true);
  });
});
