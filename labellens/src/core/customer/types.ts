export const STATES = ["Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal"] as const;
export const ISSUES = [
  "Packaging Tampering / Broken Seal",
  "Misleading Nutrition / Undeclared High Sugar Content",
  "Expired / Overwritten Best-Before Date",
  "Foreign Particle / Quality Deterioration",
  "Suspected Counterfeit / Unauthorized State Sale",
  "Legal Metrology / MRP Violation",
  "Suspected Counterfeit / Fake",
  "Tampered / Expired Label",
  "Misleading Nutrition / Quality Issue",
] as const;
export interface LabelEvidence {
  productName: string; brand: string; batch: string; fssai: string; netQuantity: string;
  mrp: string; taxes: string; manufacture: string; expiry: string;
  manufacturer: string; address: string; contact: string; ingredients: string;
  sugar: string; addedSugar: string; sodium: string; saturatedFat: string; transFat: string;
  countryOfOrigin?: string; unitSalePrice?: string; barcode?: string; qrCode?: string; allergens?: string; vegNonVeg?: string;
  energy?: string; protein?: string; carbohydrates?: string; totalFat?: string; fiber?: string;
  basis: "unknown" | "100g" | "100ml" | "serving"; servingSize: string;
}
export interface CustomerRecord {
  id: string; title: string | null; status: string; created_at: string;
  record_type: "customer_scan" | "customer_complaint" | "manufacturer_reference" | null;
  scan_state: string | null;
}
export interface ManufacturerReference {
  id: string; product_name: string; brand: string; fssai: string; net_quantity: string;
  batch_prefix: string; authorized_states: string[];
  golden?: Record<string,string>;
  sku?:string; mrp?:string; batch_format?:string;
  dispatch?:{registry_active:boolean;registered:boolean;authorized_states:string[];status:"ACTIVE_IN_TRANSIT"|"DISTRIBUTED"|"RECALLED"|null;manufacture_date:string|null;expiry_date:string|null};
}
export type AuditStatus = "COMPLIANT" | "WARNING" | "VIOLATION";
export interface AuditRule { name: string; status: AuditStatus; value: string; note: string; }

export interface LabelAnalysis { metrologyChecks: AuditRule[]; healthGrade:"A"|"B"|"C"|"D"|"E"; healthExplanation:string; hiddenSugarAliases:string[]; }
