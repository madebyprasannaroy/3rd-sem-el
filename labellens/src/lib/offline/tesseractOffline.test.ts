import { describe, it, expect } from "vitest";
import { extractFieldsFromText } from "./tesseractOffline";

describe("extractFieldsFromText (universal Indian packaged food label OCR parser)", () => {
  it("extracts statutory, nutrition, batch, USP, and customer care fields from multi-panel snack OCR output", () => {
    const sampleOcr = `
--- FRONT ---
LAY'S AMERICAN STYLE CREAM & ONION
Potato Chips

--- INGREDIENTS ---
PEPSICO INDIA HOLDINGS PVT. LTD.
P.O. BOX 27, DLF QUTAB ENCLAVE, GURUGRAM - 122002, HARYANA, INDIA
OR CALL US AT 1800 22 4020
OR EMAIL US AT CONSUMER.FEEDBACK@PEPSICO.COM
PROPRIETARY FOOD - POTATO CHIPS (15.1)
INGREDIENTS: Potato (83%), Edible Vegetable Oil, Seasoning (Sugar, Iodised Salt, Milk Solids).
ALLERGEN ADVICE: Contains Soy, Milk

--- DECLARATION ---
Mfg. & Mkt. by: PEPSICO INDIA HOLDINGS PVT. LTD.
Mkt. Lic. No. 10014064000435
N3 Lic. No. 10012031000120
8 901491 101813
MRP Rs. 25/- (INCL. OF ALL TAXES)
UNIT SALE PRICE: Rs. 0.43/- PER g
B.No: 2.9/N3 270926◊
MFD & USE BY: 27/09/26 & 24/02/27

--- NUTRITION ---
NUTRITIONAL INFORMATION SERVE SIZE 20g
Energy 2247 kJ / 537 kcal
Protein 6.7 g
Carbohydrate 53 g
Total Sugars 3.4 g
Added Sugars 2.1 g
Total Fat 33.1 g
Saturated Fat 14.9 g
Trans Fat 0.1 g
Sodium 643 mg
`;

    const result = extractFieldsFromText(sampleOcr, 72);
    const byKey = new Map(result.fields.map((f) => [f.key, f]));

    expect(byKey.get("product_name")?.value).toContain("CREAM & ONION");
    expect(byKey.get("category")?.value).toContain("POTATO CHIPS");
    expect(byKey.get("brand")?.value).toBe("Lay's");
    expect(byKey.get("fssai_license")?.value).toBe("10014064000435");
    expect(byKey.get("unit_fssai_license_n3")?.value).toBe("10012031000120");
    expect(byKey.get("barcode")?.value).toBe("8901491101813");
    expect(byKey.get("mrp")?.value).toContain("₹25");
    expect(byKey.get("mrp")?.value).toContain("incl. of all taxes");
    expect(byKey.get("unit_sale_price")?.value).toBe("₹0.43 per g");
    expect(byKey.get("batch_number")?.value).toBe("2.9/N3 270926◊");
    expect(byKey.get("date_of_manufacture")?.value).toBe("27/09/26");
    expect(byKey.get("best_before")?.value).toBe("24/02/27");
    expect(byKey.get("customer_care")?.value).toContain("1800 22 4020");
    expect(byKey.get("customer_care")?.value).toContain("CONSUMER.FEEDBACK@PEPSICO.COM");
    expect(byKey.get("allergens")?.value).toContain("Contains Soy, Milk");
    expect(byKey.get("energy_kcal")?.value).toBe("537");
    expect(byKey.get("total_sugar_g")?.value).toBe("3.4");
    expect(byKey.get("added_sugar_g")?.value).toBe("2.1");
    expect(byKey.get("sodium_mg")?.value).toBe("643");
  });

  it("extracts cleanly on arbitrary biscuit/cookie pack layouts without brand hardcoding", () => {
    const biscuitOcr = `
--- FRONT ---
BRITANNIA
Good Day Butter Cookies
SUPER SAVER PACK
NET WT: 1 kg (200 g x 5 Units)

--- DECLARATION ---
Mfg. by: BRITANNIA INDUSTRIES LTD., Bengaluru - 560017
FSSAI Lic. No. 10015043001129
MRP ₹ 180.00 (Inclusive of all taxes)
BATCH NO.: S7MD26K
PACKED ON: 24/08/26
USE BY: 23/12/26

--- NUTRITION ---
NUTRITIONAL INFORMATION
NO. OF SERVES PER PACK: 2
Energy 490 kcal % RDA 4.36
Protein 7.2 g % RDA 2
`;
    const result = extractFieldsFromText(biscuitOcr, 88);
    const byKey = new Map(result.fields.map((f) => [f.key, f]));

    expect(byKey.get("brand")?.value).toBe("Britannia");
    expect(byKey.get("product_name")?.value).toContain("Britannia");
    expect(byKey.get("product_name")?.value).toContain("Good Day Butter Cookies");
    expect(byKey.get("net_quantity")?.value).toBe("1 kg");
    expect(byKey.get("fssai_license")?.value).toBe("10015043001129");
    expect(byKey.get("mrp")?.value).toBe("₹180.00 (incl. of all taxes)");
    expect(byKey.get("batch_number")?.value).toBe("S7MD26K");
    expect(byKey.get("date_of_manufacture")?.value).toBe("24/08/26");
    expect(byKey.get("best_before")?.value).toBe("23/12/26");
  });

  it("does not misread Added Sugars as Total Sugars and handles kcal vs kJ cleanly", () => {
    const ocrText = `
--- NUTRITION ---
Energy 1900 kJ (454 kcal)
Added Sugars 5.0 g
Sodium 320 mg
`;
    const result = extractFieldsFromText(ocrText, 80);
    const byKey = new Map(result.fields.map((f) => [f.key, f]));

    expect(byKey.get("energy_kcal")?.value).toBe("454");
    expect(byKey.get("added_sugar_g")?.value).toBe("5.0");
    expect(byKey.get("total_sugar_g")).toBeUndefined();
  });

  it("returns 0 confidence when avgConfidence <= 0 and flags missing declarations", () => {
    const noisyOcr = `
--- FRONT ---
rs REY
GURUGRAM - 122002
`;
    const result = extractFieldsFromText(noisyOcr, 0);
    const byKey = new Map(result.fields.map((f) => [f.key, f]));

    expect(byKey.get("manufacturer_address")?.confidence).toBe(0);
    expect(byKey.get("mrp")?.value).toBeNull();
    expect(byKey.get("mrp")?.status).toBe("missing");
    expect(byKey.get("fssai_license")?.value).toBeNull();
    expect(result.reviewFlags).toContain("mrp");
    expect(result.reviewFlags).toContain("fssai_license");
  });

  it("rejects promo slogans, garbled fragments, and PROPRIETARY FOOD descriptor as product_name", () => {
    const noisyFrontAndBack = `
--- FRONT ---
Company A A pe Ekg 04
! FINEST POTATOES " |
Lay's
American Style Cream & Onion

--- DECLARATION ---
PROPRIETARY FOOD: Potato Fritters
Mfg. by ACME FOODS PVT. LTD.
`;
    const result = extractFieldsFromText(noisyFrontAndBack, 75);
    const byKey = new Map(result.fields.map((f) => [f.key, f]));

    expect(byKey.get("brand")?.value).toBe("Lay's");
    expect(byKey.get("product_name")?.value).toContain("Lay's");
    expect(byKey.get("product_name")?.value).toContain("American Style Cream & Onion");
    expect(byKey.get("product_name")?.value).not.toMatch(/Company A A pe Ekg/i);
    expect(byKey.get("product_name")?.value).not.toMatch(/FINEST POTATOES/i);
    expect(byKey.get("product_name")?.value).not.toMatch(/Potato Fritters/i);
    expect(byKey.get("category")?.value).toBe("Potato Fritters");
  });

  it("picks GS1-valid barcode candidate and normalizes OCR digit confusions", () => {
    const ocrWithConfusedBarcode = `
--- DECLARATION ---
Batch Ref: 1234567890123
EAN: 89O14911O1813
`;
    const result = extractFieldsFromText(ocrWithConfusedBarcode, 80);
    const byKey = new Map(result.fields.map((f) => [f.key, f]));

    expect(byKey.get("barcode")?.value).toBe("8901491101813");
  });
});
