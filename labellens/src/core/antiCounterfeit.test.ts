import { describe, it, expect } from "vitest";
import {
  verifyBarcode,
  verifyFssaiLicense,
  verifyBrandName,
  verifyBatchNumber,
  verifyGeoRouting,
  evaluateAntiCounterfeit,
  DEFAULT_MASTER_TEMPLATES,
} from "./antiCounterfeit";
import { parseQrPayload, validateGs1BarcodeChecksum } from "./fieldCanonical";

describe("Anti-Counterfeit Fraud Detection Engine", () => {
  const laysTemplate =
    DEFAULT_MASTER_TEMPLATES.find((t) => t.id === "tpl-lays-cream-onion") ||
    DEFAULT_MASTER_TEMPLATES[0];

  it("validates authentic barcode and catches check digit mismatch", () => {
    expect(verifyBarcode("8901491101813", laysTemplate)).toBeNull();

    const flag = verifyBarcode("8901491101814", laysTemplate);
    expect(flag).not.toBeNull();
    expect(flag?.code).toBe("INVALID_BARCODE_CHECKSUM");
    expect(flag?.severity).toBe("CRITICAL");
  });

  it("catches FSSAI length anomalies and license mismatches", () => {
    expect(verifyFssaiLicense("10014064000435", laysTemplate)).toBeNull();

    const lengthFlag = verifyFssaiLicense("1001406400", laysTemplate);
    expect(lengthFlag?.code).toBe("FSSAI_LENGTH_INVALID");

    const mismatchFlag = verifyFssaiLicense("19999999999999", laysTemplate);
    expect(mismatchFlag?.code).toBe("FSSAI_LICENSE_MISMATCH");
    expect(mismatchFlag?.severity).toBe("CRITICAL");
  });

  it("detects brand typosquats and knock-offs via string similarity", () => {
    expect(verifyBrandName("Lay's", laysTemplate)).toBeNull();

    const typosquat = verifyBrandName("Ley's", laysTemplate);
    expect(typosquat).not.toBeNull();
    expect(typosquat?.code).toBe("BRAND_TYPOSQUAT_DETECTED");
    expect(typosquat?.severity).toBe("CRITICAL");
  });

  it("verifies presence and template allowed_batch_regex on statutory batch numbers", () => {
    expect(verifyBatchNumber("2.9/N3 270926◊")).toBeNull();
    expect(verifyBatchNumber("BATCH-10948")).toBeNull();
    expect(verifyBatchNumber("LOT4421")).toBeNull();

    // Matches Lay's Cream & Onion allowed_batch_regex
    expect(verifyBatchNumber("2.9/N3 270926◊", laysTemplate)).toBeNull();

    // Violates allowed_batch_regex
    const mismatchFlag = verifyBatchNumber("FAKE99999", laysTemplate);
    expect(mismatchFlag).not.toBeNull();
    expect(mismatchFlag?.code).toBe("BATCH_FORMAT_MISMATCH");
    expect(mismatchFlag?.severity).toBe("HIGH");

    // Missing batch number
    const emptyFlag = verifyBatchNumber("");
    expect(emptyFlag).not.toBeNull();
    expect(emptyFlag?.code).toBe("MISSING_BATCH_NUMBER");
    expect(emptyFlag?.severity).toBe("HIGH");

    const nullFlag = verifyBatchNumber(null);
    expect(nullFlag?.code).toBe("MISSING_BATCH_NUMBER");
  });

  it("verifies authorized geo-routing cities and flags diversions", () => {
    expect(verifyGeoRouting("Bengaluru", laysTemplate)).toBeNull();

    const geoFlag = verifyGeoRouting("Guwahati", laysTemplate);
    expect(geoFlag?.code).toBe("GEO_ROUTING_DIVERSION");
    expect(geoFlag?.severity).toBe("HIGH");
  });

  it("verifies authorized states and flags interstate diversion", () => {
    expect(verifyGeoRouting({ state: "Karnataka" }, laysTemplate)).toBeNull();

    const stateFlag = verifyGeoRouting({ state: "Bihar" }, laysTemplate);
    expect(stateFlag?.code).toBe("GEO_ROUTING_DIVERSION");
    expect(stateFlag?.severity).toBe("HIGH");
    expect(stateFlag?.description).toContain("outside the authorized state distribution network");
  });

  it("evaluates complete authentic product scan with high authenticity score", () => {
    const fields = [
      { key: "brand", value: "Lay's" },
      { key: "product_name", value: "American Style Cream & Onion (58g)" },
      { key: "fssai_license", value: "10014064000435" },
      { key: "net_quantity", value: "58 g" },
      { key: "veg_non_veg", value: "veg" },
    ];

    const assessment = evaluateAntiCounterfeit(fields, {
      barcode: "8901491101813",
      batchNumber: "2.9/N3 270926◊",
      geoLocation: { city: "Bengaluru" },
    });

    expect(assessment.verdict).toBe("AUTHENTIC");
    expect(assessment.authenticity_score).toBeGreaterThanOrEqual(0.95);
    expect(assessment.flags).toHaveLength(0);
    expect(assessment.checks.brandCheck.status).toBe("passed");
    expect(assessment.checks.fssaiCheck.status).toBe("passed");
    expect(assessment.checks.barcodeCheck.status).toBe("passed");
    expect(assessment.checks.batchCheck.status).toBe("passed");
  });

  it("evaluates counterfeit product with typosquat, wrong FSSAI, and invalid batch regex as CRITICAL_COUNTERFEIT_RISK", () => {
    const fields = [
      { key: "brand", value: "Ley's" },
      { key: "product_name", value: "American Style Cream & Onion (58g)" },
      { key: "fssai_license", value: "12345678901234" },
    ];

    const assessment = evaluateAntiCounterfeit(fields, {
      batchNumber: "INVALID_BATCH",
      geoLocation: { city: "UnauthorizedTown" },
    });

    expect(assessment.verdict).toBe("CRITICAL_COUNTERFEIT_RISK");
    expect(assessment.authenticity_score).toBeLessThan(0.5);
    expect(assessment.flags.some((f) => f.code === "BRAND_TYPOSQUAT_DETECTED")).toBe(true);
    expect(assessment.flags.some((f) => f.code === "FSSAI_LICENSE_MISMATCH")).toBe(true);
    expect(assessment.flags.some((f) => f.code === "BATCH_FORMAT_MISMATCH")).toBe(true);
  });

  it("marks brandCheck as not_checked when brand is absent and still verifies other fields", () => {
    const fields = [
      { key: "product_name", value: "AMERICAN STYLE CREAM & ONION" },
      { key: "fssai_license", value: "10014064000435" },
      { key: "ean_13", value: "8901491101813" },
      { key: "batch_no", value: "2.9/N3 270926◊" },
      { key: "net_quantity", value: "58 g" },
      { key: "veg_non_veg", value: "veg" },
    ];

    const assessment = evaluateAntiCounterfeit(fields, {
      geoLocation: { city: "Bengaluru" },
    });

    expect(assessment.matched_template_id).toBe("tpl-lays-cream-onion");
    expect(assessment.checks.brandCheck.status).toBe("not_checked");
    expect(assessment.checks.fssaiCheck.status).toBe("passed");
    expect(assessment.checks.barcodeCheck.status).toBe("passed");
    expect(assessment.checks.batchCheck.status).toBe("passed");
    expect(assessment.checks.geoCheck.status).toBe("passed");
    expect(assessment.checks.formulaCheck.status).toBe("passed");
    expect(assessment.verdict).toBe("AUTHENTIC");
  });

  it("marks batch check as failed when batch number is not found", () => {
    const fields = [
      { key: "product_name", value: "AMERICAN STYLE CREAM & ONION" },
      { key: "fssai_license", value: "10014064000435" },
      { key: "ean_13", value: "8901491101813" },
    ];

    const assessment = evaluateAntiCounterfeit(fields, {});
    expect(assessment.checks.batchCheck.status).toBe("failed");
    expect(assessment.flags.some((f) => f.code === "MISSING_BATCH_NUMBER")).toBe(true);
  });

  it("normalizes carbohydrates_g and handles malformed template batch regexes safely", () => {
    const customTemplate = {
      ...laysTemplate,
      allowed_batch_regex: "[invalid-unclosed-regex",
    };
    const fields = [
      { key: "brand", value: "Lay's" },
      { key: "product_name", value: "American Style Cream & Onion (58g)" },
      { key: "fssai_license", value: "10014064000435" },
      { key: "ean_13", value: "8901491101813" },
      { key: "batch_number", value: "2.9/N3 270926◊" },
      { key: "carbohydrates_g", value: "10" },
    ];

    const assessment = evaluateAntiCounterfeit(fields, {}, [customTemplate]);
    expect(assessment.checks.batchCheck.status).toBe("passed");
    expect(assessment.flags.some((f) => f.code === "CARBOHYDRATE_DISCREPANCY")).toBe(true);
  });

  it("validates GS1 checksums for EAN-13, UPC-A (12-digit), and EAN-8 (8-digit)", () => {
    expect(validateGs1BarcodeChecksum("8901491101813")).toMatchObject({ format: "EAN-13", valid: true });
    expect(validateGs1BarcodeChecksum("036000291452")).toMatchObject({ format: "UPC-A", valid: true });
    expect(validateGs1BarcodeChecksum("96385074")).toMatchObject({ format: "EAN-8", valid: true });

    expect(verifyBarcode("036000291452")).toBeNull();
    expect(verifyBarcode("036000291459")?.code).toBe("INVALID_BARCODE_CHECKSUM");
    expect(verifyBarcode("96385074")).toBeNull();
    expect(verifyBarcode("96385075")?.code).toBe("INVALID_BARCODE_CHECKSUM");
  });

  it("parses QR code URLs, bare domains, and plain token payloads safely", () => {
    expect(parseQrPayload("https://www.pepsicoindia.co.in/lays/batch/123")).toEqual({
      data: "https://www.pepsicoindia.co.in/lays/batch/123",
      isUrl: true,
      domain: "pepsicoindia.co.in",
    });
    expect(parseQrPayload("lays.com/promo")).toEqual({
      data: "lays.com/promo",
      isUrl: true,
      domain: "lays.com",
    });
    expect(parseQrPayload("BATCH-LOT-9921")).toEqual({
      data: "BATCH-LOT-9921",
      isUrl: false,
    });
  });
});
