/**
 * fieldCanonical.ts — Shared canonical field-key normalization and product title composition.
 * Kept dependency-free so both client components and server extractors share identical rules.
 */

const KEY_ALIASES: Record<string, string> = {
  mfg_date: "date_of_manufacture",
  manufacturing_date: "date_of_manufacture",
  packing_date: "date_of_manufacture",
  date_of_packing: "date_of_manufacture",
  date_of_import: "date_of_manufacture",
  carbohydrate_g: "carbohydrates_g",
  carbs_g: "carbohydrates_g",
  ean_13: "barcode",
  ean13: "barcode",
  gtin: "barcode",
  upc: "barcode",
  bar_code: "barcode",
  barcode_number: "barcode",
  qr_code: "qr_code_data",
  qr_data: "qr_code_data",
  qr_url: "qr_code_data",
  use_by: "expiry_date",
  expiry: "expiry_date",
};

/**
 * Normalizes known alias keys to a single canonical key across Gemini, Tesseract,
 * Legal Metrology rules, Anti-Counterfeit checks, and role projections.
 */
export function canonicalizeFieldKey(rawKey: string): string {
  const cleaned = rawKey.trim().toLowerCase();
  return KEY_ALIASES[cleaned] || rawKey.trim();
}

/**
 * Validates GS1 modulo-10 check digits for EAN-13 (13 digits), UPC-A (12 digits), and EAN-8 (8 digits).
 */
export function validateGs1BarcodeChecksum(raw: string): {
  digits: string;
  format: "EAN-13" | "UPC-A" | "EAN-8" | null;
  valid: boolean;
  expectedCheckDigit?: number;
} {
  const digits = raw.replace(/[^0-9]/g, "");
  const format =
    digits.length === 13
      ? "EAN-13"
      : digits.length === 12
        ? "UPC-A"
        : digits.length === 8
          ? "EAN-8"
          : null;

  if (!format) {
    return { digits, format: null, valid: false };
  }

  const payloadLen = digits.length - 1;
  let sum = 0;
  for (let i = 0; i < payloadLen; i++) {
    const weight = (payloadLen - 1 - i) % 2 === 0 ? 3 : 1;
    sum += parseInt(digits[i], 10) * weight;
  }
  const expectedCheckDigit = (10 - (sum % 10)) % 10;
  const actualCheckDigit = parseInt(digits[payloadLen], 10);

  return {
    digits,
    format,
    valid: expectedCheckDigit === actualCheckDigit,
    expectedCheckDigit,
  };
}

/**
 * Parses a decoded QR payload to extract URL / domain metadata safely.
 */
export function parseQrPayload(raw: string): {
  data: string;
  isUrl: boolean;
  domain?: string;
} {
  const trimmed = raw.trim();
  try {
    const candidate = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)
        ? `https://${trimmed}`
        : null;
    if (candidate) {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return { data: trimmed, isUrl: true, domain: parsed.hostname.replace(/^www\./i, "") };
      }
    }
  } catch {
    // Non-URL QR payload
  }
  return { data: trimmed, isUrl: false };
}

/**
 * Builds a clean commercial product title from brand + product_name without duplicating brand.
 */
export function composeProductTitle(
  brand?: string | null,
  productName?: string | null,
  titleHint?: string | null
): string {
  const hint = titleHint?.trim();
  if (hint) return hint;

  const cleanBrand = brand?.trim() || "";
  const cleanName = productName?.trim() || "";

  if (cleanBrand && cleanName) {
    const normBrand = cleanBrand.toLowerCase().replace(/[^a-z0-9]/g, "");
    const normName = cleanName.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (normName.includes(normBrand) || cleanName.toLowerCase().includes(cleanBrand.toLowerCase())) {
      return cleanName;
    }
    return `${cleanBrand} ${cleanName}`;
  }

  return cleanName || cleanBrand || "New Package Scan";
}
