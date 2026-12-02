/**
 * roleView.ts — Strict Role-View Guard, Portal Router, and Payload Projection
 *
 * Ensures Consumer, Manufacturer, and Inspector workspaces remain strictly
 * isolated at both route and component-projection levels.
 */

import type { Role } from "./roles";
import { canonicalizeFieldKey } from "./fieldCanonical";

export type PortalPath = "/consumer" | "/manufacturer" | "/inspector";

export interface RoleViewConfig {
  role: Role;
  portalPath: PortalPath;
  portalName: string;
  portalSubtitle: string;
  // Consumer-only features
  showPlainLanguageNutrition: boolean;
  showConsumerChat: boolean;
  showInternationalComparison: boolean;
  showIngredientSummary: boolean;
  // Manufacturer-only features
  showPrePrintChecklist: boolean;
  showDraftVersioning: boolean;
  showReportExport: boolean;
  showStateAllocations: boolean;
  // Inspector-only / verification features
  showComplianceRules: boolean;
  showInspectorGovernance: boolean;
  showAuditLog: boolean;
  showAntiCounterfeit: boolean;
  showOfflineMetrologyPanel: boolean;
  showRawOcrEvidence: boolean;
}

const PORTAL_PATHS: Record<Role, PortalPath> = {
  customer: "/consumer",
  manufacturer: "/manufacturer",
  inspector: "/inspector",
};

const ROLE_VIEW_CONFIGS: Record<Role, RoleViewConfig> = {
  customer: {
    role: "customer",
    portalPath: "/consumer",
    portalName: "Consumer Portal",
    portalSubtitle: "Nutrition & Summary",
    showPlainLanguageNutrition: true,
    showConsumerChat: true,
    showInternationalComparison: true,
    showIngredientSummary: true,
    showPrePrintChecklist: false,
    showDraftVersioning: false,
    showReportExport: false,
    showStateAllocations: false,
    showComplianceRules: false,
    showInspectorGovernance: false,
    showAuditLog: false,
    showAntiCounterfeit: false,
    showOfflineMetrologyPanel: false,
    showRawOcrEvidence: false,
  },
  manufacturer: {
    role: "manufacturer",
    portalPath: "/manufacturer",
    portalName: "Manufacturer Portal",
    portalSubtitle: "Draft-Label & Pre-Print Compliance",
    showPlainLanguageNutrition: false,
    showConsumerChat: false,
    showInternationalComparison: false,
    showIngredientSummary: false,
    showPrePrintChecklist: true,
    showDraftVersioning: true,
    showReportExport: true,
    showStateAllocations: true,
    showComplianceRules: false,
    showInspectorGovernance: false,
    showAuditLog: false,
    showAntiCounterfeit: false,
    showOfflineMetrologyPanel: true,
    showRawOcrEvidence: true,
  },
  inspector: {
    role: "inspector",
    portalPath: "/inspector",
    portalName: "Inspector Portal",
    portalSubtitle: "Rule Verification & Governance",
    showPlainLanguageNutrition: false,
    showConsumerChat: false,
    showInternationalComparison: false,
    showIngredientSummary: false,
    showPrePrintChecklist: false,
    showDraftVersioning: false,
    showReportExport: false,
    showStateAllocations: false,
    showComplianceRules: true,
    showInspectorGovernance: true,
    showAuditLog: true,
    showAntiCounterfeit: true,
    showOfflineMetrologyPanel: true,
    showRawOcrEvidence: true,
  },
};

/** Returns the dedicated portal route for a given role. */
export function getPortalPathForRole(role: Role): PortalPath {
  return PORTAL_PATHS[role] ?? "/consumer";
}

/** Returns the strict UI capability configuration for a given role. */
export function getRoleViewConfig(role: Role): RoleViewConfig {
  return ROLE_VIEW_CONFIGS[role] ?? ROLE_VIEW_CONFIGS.customer;
}

/** Route guard helper: checks whether the active session role may enter a portal. */
export function canAccessPortal(activeRole: Role | null | undefined, portalRole: Role): boolean {
  return activeRole === portalRole;
}

/** Minimal scan list item shape used for role filtering */
export interface RoleScanItem {
  id: string;
  scan_type?: string | null;
}

/** Filters scan feed items so roles only receive scans relevant to their portal. */
export function filterScansForRole<T extends RoleScanItem>(scans: T[], role: Role): T[] {
  if (role === "customer") {
    return scans.filter((s) => s.scan_type !== "draft_label");
  }
  if (role === "manufacturer") {
    return scans.filter((s) => s.scan_type === "draft_label");
  }
  return scans;
}

/** Keys belonging to Consumer Nutrition & Pack Summary */
const CONSUMER_FIELD_KEYS = new Set([
  "product_name",
  "brand",
  "category",
  "veg_non_veg",
  "net_quantity",
  "serving_size",
  "nutrition_basis",
  "ingredients",
  "allergens",
  "palm_oil_present",
  "energy_kcal",
  "total_fat_g",
  "saturated_fat_g",
  "trans_fat_g",
  "cholesterol_mg",
  "sodium_mg",
  "potassium_mg",
  "carbohydrates_g",
  "dietary_fiber_g",
  "total_sugar_g",
  "added_sugar_g",
  "protein_g",
  "vitamin_a",
  "vitamin_c",
  "vitamin_d",
  "iron",
  "calcium",
  "qr_code_data",
]);

/** Keys belonging to Inspector Rule Verification & Legal Metrology Evidence */
const INSPECTOR_EVIDENCE_KEYS = new Set([
  "product_name",
  "commodity_name",
  "generic_name",
  "brand",
  "manufacturer_name",
  "manufacturer_address",
  "manufacturer",
  "packer_name",
  "packer_address",
  "packer",
  "importer_name",
  "importer_address",
  "importer",
  "country_of_origin",
  "customer_care",
  "consumer_care",
  "consumer_complaints",
  "net_quantity",
  "net_weight",
  "net_content",
  "net_qty",
  "mrp",
  "maximum_retail_price",
  "unit_sale_price",
  "usp",
  "unit_price",
  "date_of_manufacture",
  "mfg_date",
  "manufacturing_date",
  "packing_date",
  "date_of_packing",
  "date_of_import",
  "best_before",
  "expiry_date",
  "use_by",
  "expiry",
  "fssai_license",
  "unit_fssai_license_n3",
  "batch_number",
  "barcode",
  "qr_code_data",
  "veg_non_veg",
  "category",
  "ingredients",
  "allergens",
]);

/**
 * Projects extracted scan fields for the active role:
 * - customer: Nutrition & Pack/Ingredient Summary only (excludes statutory audit keys)
 * - inspector: Rule-verification OCR evidence only (excludes consumer nutrition rows)
 * - manufacturer: All pre-print declaration fields needed for draft checklist
 */
export function projectScanFieldsForRole<T extends { key: string }>(fields: T[], role: Role): T[] {
  if (role === "customer") {
    return fields.filter((f) => {
      const k = canonicalizeFieldKey(f.key).toLowerCase();
      return (
        CONSUMER_FIELD_KEYS.has(k) ||
        k.includes("sugar") ||
        k.includes("sodium") ||
        k.includes("fat") ||
        k.includes("energy") ||
        k.includes("protein") ||
        k.includes("carb") ||
        k.includes("fiber") ||
        k.includes("vitamin")
      );
    });
  }

  if (role === "inspector") {
    return fields.filter((f) => {
      const rawLower = f.key.toLowerCase();
      const canonicalLower = canonicalizeFieldKey(f.key).toLowerCase();
      return INSPECTOR_EVIDENCE_KEYS.has(rawLower) || INSPECTOR_EVIDENCE_KEYS.has(canonicalLower);
    });
  }

  // manufacturer sees full pre-print label declaration fields
  return fields;
}

