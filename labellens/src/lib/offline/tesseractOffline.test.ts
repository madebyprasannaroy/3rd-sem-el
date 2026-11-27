import { describe, it, expect } from "vitest";
import { extractFieldsFromText } from "./tesseractOffline";

describe("extractFieldsFromText (Indian packaged food label OCR parser)", () => {
  it("extracts statutory, nutrition, and contact fields from Lay's style OCR output", () => {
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
8 901491 101813
MRP Rs. 25/- (INCL. OF ALL TAXES)
UNIT SALE PRICE: Rs. 0.43/- PER g
MFD & USE BY: 27/09/26 & 24/02/27

--- NUTRITION ---
NUTRITIONAL INFORMATION SERVE SIZE 20g
Energy 537 kcal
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

    expect(byKey.get("product_name")?.value).toContain("POTATO CHIPS");
    expect(byKey.get("brand")?.value?.toUpperCase()).toContain("LAY");
    expect(byKey.get("fssai_license")?.value).toBe("10014064000435");
    expect(byKey.get("barcode")?.value).toBe("8901491101813");
    expect(byKey.get("mrp")?.value).toContain("₹25");
    expect(byKey.get("mrp")?.value).toContain("incl. of all taxes");
    expect(byKey.get("unit_sale_price")?.value).toBe("₹0.43 per g");
    expect(byKey.get("date_of_manufacture")?.value).toBe("27/09/26");
    expect(byKey.get("best_before")?.value).toBe("24/02/27");
    expect(byKey.get("customer_care")?.value).toContain("1800 22 4020");
    expect(byKey.get("customer_care")?.value).toContain("CONSUMER.FEEDBACK@PEPSICO.COM");
    expect(byKey.get("allergens")?.value).toContain("Contains Soy, Milk");
    expect(byKey.get("energy_kcal")?.value).toBe("537");
    expect(byKey.get("sodium_mg")?.value).toBe("643");
  });

  it("flags low-confidence and missing declarations for review without inventing values", () => {
    const noisyOcr = `
--- FRONT ---
rs REY
GURUGRAM - 122002
`;
    const result = extractFieldsFromText(noisyOcr, 42);
    const byKey = new Map(result.fields.map((f) => [f.key, f]));

    expect(byKey.get("mrp")?.value).toBeNull();
    expect(byKey.get("mrp")?.status).toBe("missing");
    expect(byKey.get("fssai_license")?.value).toBeNull();
    expect(result.reviewFlags).toContain("mrp");
    expect(result.reviewFlags).toContain("fssai_license");
  });
});

