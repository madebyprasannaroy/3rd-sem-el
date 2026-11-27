import { describe, it, expect } from "vitest";
import {
  getPortalPathForRole,
  getRoleViewConfig,
  canAccessPortal,
  filterScansForRole,
  projectScanFieldsForRole,
} from "./roleView";

describe("roleView strict portal isolation", () => {
  it("maps each role to its dedicated isolated portal path", () => {
    expect(getPortalPathForRole("customer")).toBe("/consumer");
    expect(getPortalPathForRole("manufacturer")).toBe("/manufacturer");
    expect(getPortalPathForRole("inspector")).toBe("/inspector");
  });

  it("enforces cross-portal access guard", () => {
    expect(canAccessPortal("customer", "customer")).toBe(true);
    expect(canAccessPortal("customer", "inspector")).toBe(false);
    expect(canAccessPortal("inspector", "customer")).toBe(false);
    expect(canAccessPortal("manufacturer", "inspector")).toBe(false);
  });

  it("isolates consumer vs inspector vs manufacturer view capabilities", () => {
    const consumer = getRoleViewConfig("customer");
    expect(consumer.showPlainLanguageNutrition).toBe(true);
    expect(consumer.showConsumerChat).toBe(true);
    expect(consumer.showInternationalComparison).toBe(true);
    expect(consumer.showComplianceRules).toBe(false);
    expect(consumer.showInspectorGovernance).toBe(false);
    expect(consumer.showOfflineMetrologyPanel).toBe(false);
    expect(consumer.showAntiCounterfeit).toBe(false);

    const inspector = getRoleViewConfig("inspector");
    expect(inspector.showComplianceRules).toBe(true);
    expect(inspector.showInspectorGovernance).toBe(true);
    expect(inspector.showOfflineMetrologyPanel).toBe(true);
    expect(inspector.showPlainLanguageNutrition).toBe(false);
    expect(inspector.showConsumerChat).toBe(false);
    expect(inspector.showInternationalComparison).toBe(false);

    const manufacturer = getRoleViewConfig("manufacturer");
    expect(manufacturer.showPrePrintChecklist).toBe(true);
    expect(manufacturer.showReportExport).toBe(true);
    expect(manufacturer.showPlainLanguageNutrition).toBe(false);
    expect(manufacturer.showConsumerChat).toBe(false);
    expect(manufacturer.showInspectorGovernance).toBe(false);
  });

  it("filters scan lists and projects fields per role", () => {
    const mixedScans = [
      { id: "1", scan_type: "product" },
      { id: "2", scan_type: "draft_label" },
    ];
    expect(filterScansForRole(mixedScans, "customer").map((s) => s.id)).toEqual(["1"]);
    expect(filterScansForRole(mixedScans, "manufacturer").map((s) => s.id)).toEqual(["2"]);
    expect(filterScansForRole(mixedScans, "inspector").map((s) => s.id)).toEqual(["1", "2"]);

    const mixedFields = [
      { key: "product_name" },
      { key: "total_sugar_g" },
      { key: "sodium_mg" },
      { key: "ingredients" },
      { key: "mrp" },
      { key: "fssai_license" },
      { key: "manufacturer_address" },
    ];

    const consumerKeys = projectScanFieldsForRole(mixedFields, "customer").map((f) => f.key);
    expect(consumerKeys).toEqual(["product_name", "total_sugar_g", "sodium_mg", "ingredients"]);
    expect(consumerKeys).not.toContain("mrp");
    expect(consumerKeys).not.toContain("fssai_license");

    const inspectorKeys = projectScanFieldsForRole(mixedFields, "inspector").map((f) => f.key);
    expect(inspectorKeys).toContain("mrp");
    expect(inspectorKeys).toContain("fssai_license");
    expect(inspectorKeys).toContain("manufacturer_address");
    expect(inspectorKeys).not.toContain("total_sugar_g");
    expect(inspectorKeys).not.toContain("sodium_mg");
  });
});

