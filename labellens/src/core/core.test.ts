// Unit tests for the pure core logic: permission matrix, status machine, upload validation.
import { describe, it, expect } from "vitest";
import { can, isRole } from "./roles";
import { canTransition, assertTransition } from "./scanStatus";
import { validateUpload, normalizePanelForDb, MAX_UPLOAD_BYTES } from "./uploadValidation";
import { canonicalizeFieldKey, composeProductTitle } from "./fieldCanonical";
import { normalizeGeminiOutput } from "./geminiExtractor";
import { runLegalMetrologyChecks } from "./rules/legalMetrologyOffline";
import { projectScanFieldsForRole } from "./roleView";

describe("permission matrix", () => {
  it("lets only inspectors read all scans and the audit log", () => {
    expect(can("inspector", "scan.read.all")).toBe(true);
    expect(can("inspector", "audit.read")).toBe(true);
    for (const r of ["customer", "manufacturer"]) {
      expect(can(r, "scan.read.all")).toBe(false);
      expect(can(r, "audit.read")).toBe(false);
    }
  });
  it("denies unknown or missing roles", () => {
    expect(can(null, "scan.create")).toBe(false);
    expect(can("admin", "scan.create")).toBe(false);
    expect(isRole("hacker")).toBe(false);
  });
  it("lets every role create scans and upload images", () => {
    for (const r of ["customer", "manufacturer", "inspector"]) {
      expect(can(r, "scan.create")).toBe(true);
      expect(can(r, "image.upload")).toBe(true);
    }
  });
});

describe("scan status machine", () => {
  it("allows the normal happy path", () => {
    expect(canTransition("uploaded", "processing")).toBe(true);
    expect(canTransition("processing", "needs_review")).toBe(true);
    expect(canTransition("needs_review", "reviewed")).toBe(true);
  });
  it("blocks skipping steps and leaving a completed scan", () => {
    expect(canTransition("uploaded", "completed")).toBe(false);
    expect(canTransition("completed", "processing")).toBe(false);
    expect(() => assertTransition("uploaded", "reviewed")).toThrow();
  });
  it("allows retry after failure", () => {
    expect(canTransition("failed", "processing")).toBe(true);
  });
});

describe("upload validation", () => {
  const jpegHead = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0]);
  it("accepts a valid JPEG and normalizes full_pack to front", () => {
    expect(validateUpload({ mime: "image/jpeg", size: 1000, panel: "front", head: jpegHead }).ok).toBe(true);
    expect(validateUpload({ mime: "image/jpeg", size: 1000, panel: "full_pack", head: jpegHead }).ok).toBe(true);
    expect(normalizePanelForDb("full_pack")).toBe("front");
    expect(normalizePanelForDb("nutrition")).toBe("nutrition");
  });
  it("rejects wrong type, oversize, empty, unknown panel", () => {
    expect(validateUpload({ mime: "application/pdf", size: 10, panel: "front" }).ok).toBe(false);
    expect(validateUpload({ mime: "image/png", size: MAX_UPLOAD_BYTES + 1, panel: "front" }).ok).toBe(false);
    expect(validateUpload({ mime: "image/png", size: 0, panel: "front" }).ok).toBe(false);
    expect(validateUpload({ mime: "image/png", size: 10, panel: "back" }).ok).toBe(false);
  });
  it("rejects a file whose bytes are not an image even if the mime says so", () => {
    expect(validateUpload({ mime: "image/jpeg", size: 10, panel: "front", head: new Uint8Array(10) }).ok).toBe(false);
  });
});

describe("Gemini normalization, canonical keys & title composition", () => {
  it("normalizes mfg_date, carbohydrate_g, and ean_13 to canonical keys and feeds Legal Metrology + Inspector views", () => {
    const normalized = normalizeGeminiOutput({
      detected_panels: ["front", "declaration", "nutrition"],
      product_summary: {
        brand: "Lay's",
        product_name: "American Style Cream & Onion",
        category: "Potato Fritters",
        veg_non_veg: "veg",
      },
      fields: [
        { key: "mfg_date", value: "27/09/26", confidence: 0.92, status: "ok", panel_source: "declaration" },
        { key: "expiry_date", value: "24/02/27", confidence: 0.91, status: "ok", panel_source: "declaration" },
        { key: "carbohydrate_g", value: "53", unit: "g", confidence: 0.9, status: "ok", panel_source: "nutrition" },
        { key: "ean_13", value: "8901491101813", confidence: 0.95, status: "ok", panel_source: "declaration" },
      ],
    });

    const keys = normalized.fields.map((f) => f.key);
    expect(keys).toContain("date_of_manufacture");
    expect(keys).toContain("expiry_date");
    expect(keys).toContain("carbohydrates_g");
    expect(keys).toContain("barcode");
    expect(keys).not.toContain("mfg_date");

    const metrology = runLegalMetrologyChecks(normalized.fields);
    expect(metrology.findings.find((f) => f.ruleId === "LM-PC-R6-DATE")?.status).toBe("PASS");
    expect(metrology.findings.find((f) => f.ruleId === "LM-PC-R6-BB")?.status).toBe("PASS");

    const inspectorKeys = projectScanFieldsForRole(normalized.fields, "inspector").map((f) => f.key);
    expect(inspectorKeys).toContain("date_of_manufacture");
    expect(inspectorKeys).toContain("barcode");
  });

  it("composes brand + product_name cleanly without duplicating brand", () => {
    expect(canonicalizeFieldKey("mfg_date")).toBe("date_of_manufacture");
    expect(composeProductTitle("Lay's", "American Style Cream & Onion")).toBe(
      "Lay's American Style Cream & Onion"
    );
    expect(composeProductTitle("Lay's", "Lay's India's Magic Masala")).toBe(
      "Lay's India's Magic Masala"
    );
    expect(composeProductTitle("Lay's", "American Style Cream & Onion", "Custom Title")).toBe(
      "Custom Title"
    );
  });
});
