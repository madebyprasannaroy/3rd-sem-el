import { describe, it, expect } from "vitest";
import { runLegalMetrologyChecks, type FieldInput } from "./legalMetrologyOffline";

describe("runLegalMetrologyChecks (Legal Metrology PC Rules 2011)", () => {
  it("passes compliant packaged commodity declarations and includes preliminary disclaimer", () => {
    const fields: FieldInput[] = [
      { key: "product_name", value: "Digestive Whole Wheat Biscuits", confidence: 0.92, status: "ok" },
      { key: "manufacturer_address", value: "ABC Foods Pvt Ltd, Plot 14, Peenya Industrial Area, Bengaluru 560058", confidence: 0.9, status: "ok" },
      { key: "customer_care", value: "care@abcfoods.in / 1800-123-4567", confidence: 0.88, status: "ok" },
      { key: "net_quantity", value: "200 g", confidence: 0.95, status: "ok" },
      { key: "date_of_manufacture", value: "Oct 2026", confidence: 0.9, status: "ok" },
      { key: "best_before", value: "6 months from manufacture", confidence: 0.9, status: "ok" },
      { key: "mrp", value: "MRP ₹40.00 incl. of all taxes", confidence: 0.94, status: "ok" },
      { key: "unit_sale_price", value: "₹0.20 per g", confidence: 0.85, status: "ok" },
    ];

    const report = runLegalMetrologyChecks(fields);

    expect(report.summary.failed).toBe(0);
    expect(report.summary.passed).toBe(8);
    expect(report.disclaimer).toContain("PRELIMINARY COMPUTATIONAL CHECK ONLY");
    expect(report.disclaimer).toContain("Legal Metrology (Packaged Commodities) Rules, 2011");
  });

  it("flags prohibited misleading qualifiers on net quantity", () => {
    const fields: FieldInput[] = [
      { key: "net_quantity", value: "Approx 250 g when packed", confidence: 0.92, status: "ok" },
    ];

    const report = runLegalMetrologyChecks(fields);
    const netQtyFinding = report.findings.find((f) => f.ruleId === "LM-PC-R6-NETQTY");

    expect(netQtyFinding?.status).toBe("FAIL");
    expect(netQtyFinding?.reason).toContain("prohibited misleading qualifier");
  });

  it("flags conflicting MRP values as FAIL for potential over-stickering", () => {
    const fields: FieldInput[] = [
      { key: "mrp", value: "MRP ₹50.00 incl. of all taxes", confidence: 0.9, status: "ok" },
      { key: "notes", value: "Old sticker MRP Rs 40.00", confidence: 0.9, status: "ok" },
    ];

    const report = runLegalMetrologyChecks(fields);
    const mrpFinding = report.findings.find((f) => f.ruleId === "LM-PC-R6-MRP");

    expect(mrpFinding?.status).toBe("FAIL");
    expect(mrpFinding?.reason).toContain("conflicting MRP");
  });

  it("flags low-confidence declarations as NEEDS_REVIEW and missing mandatory ones as FAIL", () => {
    const fields: FieldInput[] = [
      { key: "product_name", value: "Spiced Chips", confidence: 0.42, status: "uncertain" },
    ];

    const report = runLegalMetrologyChecks(fields);
    const nameFinding = report.findings.find((f) => f.ruleId === "LM-PC-R6A-NAME");
    const mfgFinding = report.findings.find((f) => f.ruleId === "LM-PC-R5-MFG");
    const uspFinding = report.findings.find((f) => f.ruleId === "LM-PC-R6-USP");

    expect(nameFinding?.status).toBe("NEEDS_REVIEW");
    expect(mfgFinding?.status).toBe("FAIL");
    expect(uspFinding?.status).toBe("NOT_APPLICABLE");
  });
});

