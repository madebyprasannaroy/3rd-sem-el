import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import { canonicalizeFieldKey } from "./fieldCanonical";

export function getCandidateGeminiModels(): string[] {
  const userModel = process.env.GEMINI_MODEL?.trim();
  return Array.from(
    new Set([
      ...(userModel ? [userModel] : []),
      "gemini-3-flash-preview",
      "gemini-3.5-flash-lite",
      "gemini-3.6-flash",
      "gemini-3.5-flash",
      "gemini-3.8-flash",
    ])
  );
}

export const ExtractedFieldResultSchema = z.object({
  key: z.string(),
  value: z.string().nullable(),
  unit: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1),
  status: z.enum(["ok", "uncertain", "missing"]),
  panel_source: z.enum(["front", "ingredients", "nutrition", "declaration", "unknown"]),
  bounding_box: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
});

export type ExtractedFieldResult = z.infer<typeof ExtractedFieldResultSchema>;

export const ExtractionResponseSchema = z.object({
  detected_panels: z.array(z.enum(["front", "ingredients", "nutrition", "declaration"])),
  product_summary: z.object({
    product_name: z.string().nullable(),
    brand: z.string().nullable(),
    category: z.string().nullable().optional(),
    veg_non_veg: z
      .enum(["veg", "non_veg", "uncertain", "missing"])
      .nullable()
      .optional()
      .transform((v) => v ?? "uncertain"),
  }),
  fields: z.array(ExtractedFieldResultSchema),
});

export type ExtractionResponse = z.infer<typeof ExtractionResponseSchema>;

export interface ImageInput {
  panelHint?: string;
  mimeType: string;
  buffer: Buffer;
  assetId?: string;
}

export interface ExtractionResult {
  ok: boolean;
  result: ExtractionResponse;
  fields: ExtractedFieldResult[];
  detected_panels: ("front" | "ingredients" | "nutrition" | "declaration")[];
  product_summary: {
    product_name: string | null;
    brand: string | null;
    category?: string | null;
    veg_non_veg: "veg" | "non_veg" | "uncertain" | "missing";
  };
  model?: string;
  latencyMs?: number;
  error?: string;
  message?: string;
}

export class GeminiConfigError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 422) {
    super(message);
    this.name = "GeminiConfigError";
    this.statusCode = statusCode;
  }
}

const SYSTEM_INSTRUCTION = `You are an expert AI Food Packaging OCR Specialist and Compliance Analyst specializing in packaged food products under Indian FSSAI regulations and Legal Metrology (Packaged Commodities) Rules, 2011.

Your task is to perform thorough optical character recognition (OCR) on the uploaded food packaging image(s) and extract EVERY visible declaration, nutrition value, barcode, QR text, and packaging field with exact bounding box coordinates.

RULES:
1. ONLY return fields that are ACTUALLY VISIBLE AND READABLE in the uploaded packaging image(s).
2. DO NOT invent or output placeholder fields or keys with null or "missing" values. If a field or panel is not visible in the image, simply omit it.
3. Brand vs. Parent Company & Product Name vs. Tagline / Proprietary Category:
   - "brand" MUST be the prominent commercial consumer trademark/logo printed on the front of the pack (e.g., "Lay's", "Kurkure", "Britannia", "Parle", "Haldiram's"). Visually read stylized, cursive, curved, or ribbon logos carefully. Only fall back to the corporate manufacturer name (e.g., "PepsiCo") if no consumer brand logo exists.
   - "product_name" MUST be the complete consumer-facing product and variant/flavor name from the front of the pack (e.g., "Lay's American Style Cream & Onion Potato Chips"). NEVER output promotional taglines (e.g., "Finest Potatoes", "New Improved", "Serving Suggestion") or back-of-pack FSSAI proprietary food descriptors (e.g., "Potato Fritters", "Namkeen", "Salted Snacks") as "product_name" — extract those strictly into "category".
4. Sideways / 90°-Rotated Text & Inkjet Stamps:
   - Carefully read text blocks printed vertically or rotated 90° or 270° (very common for Indian nutrition tables and side-margin MRP / USP / Mfg Date / Use By / Batch No. blocks).
   - Carefully read dot-matrix / thermal / inkjet-stamped batch numbers, manufacturing dates, use-by dates, and MRP strings.
5. Multi-Plant FSSAI Mapping & Barcode / QR Extraction:
   - Extract both the primary corporate 14-digit "fssai_license" AND plant-specific "unit_fssai_license_n3" (explicitly matching plant prefixes like N1/N2/N3/N4/N5 found in "batch_number" against the "N1 Lic. No. ... N3 Lic. No. ..." block on the declaration panel).
   - Extract "barcode" (all EAN-13 / EAN-8 / UPC-A digits printed beneath the barcode bars, e.g., "8901491101813") and "qr_code_data" (any visible URL, GS1 link, or code printed alongside a QR code).
6. Extract ALL visible fields using these exact canonical keys whenever present:
   - Product Identity ("front"):
     * "product_name": Full commercial product + flavor/variant name from the front pack.
     * "brand": Commercial consumer brand or trademark logo name.
     * "category": Food category or proprietary food description if printed (e.g., "Potato Fritters", "Proprietary Food - Potato Chips (15.1)").
     * "veg_non_veg": "veg" (green dot in green square) or "non_veg" (brown triangle in brown square).
     * "net_quantity": Net weight / volume / count as printed (e.g., "58 g", "500 ml").
   - Statutory Declarations ("declaration"):
     * "mrp": Maximum Retail Price including currency symbol and tax note if printed (e.g., "₹25.00 (incl. of all taxes)").
     * "unit_sale_price": Unit Sale Price / USP if printed (e.g., "₹0.43 per g").
     * "fssai_license": Primary 14-digit FSSAI license number.
     * "unit_fssai_license_n3": Secondary/plant 14-digit FSSAI license number matching the batch plant prefix (e.g., N3).
     * "batch_number": Batch or lot number exactly as printed (e.g., "2.9/N3 270926◊", "PEP10294", "LOT 4421").
     * "date_of_manufacture": Manufacturing / packing / import date (e.g., "27/09/26", "Oct 2026").
     * "expiry_date": Expiry / Use By date if printed.
     * "best_before": Best before duration or date if printed.
     * "country_of_origin": Country of origin if printed (e.g., "India").
     * "barcode": Printed GS1 / EAN-13 / EAN-8 / UPC barcode digits beneath the barcode lines.
     * "qr_code_data": Visible URL or code printed alongside a QR code if present.
     * "manufacturer_name": Manufacturer / marketer company name.
     * "manufacturer_address": Manufacturer / marketer full address.
     * "packer_name": Packer company name if separately declared.
     * "packer_address": Packer address if separately declared.
     * "importer_name": Importer company name if declared.
     * "importer_address": Importer address if declared.
     * "customer_care": Consumer care phone, toll-free number, email, or feedback address.
   - Ingredients & Allergens ("ingredients"):
     * "ingredients": Complete ingredient sequence as printed.
     * "allergens": Allergen declaration / "Contains ..." statement if printed.
   - Nutrition Facts ("nutrition") — extract declared numbers as printed (per 100g or per serving):
     * "serving_size": Serving size as printed if shown (e.g., "20 g").
     * "energy_kcal": Energy in kcal (number, unit: "kcal").
     * "protein_g": Protein (number, unit: "g").
     * "carbohydrates_g": Total Carbohydrates (number, unit: "g").
     * "total_sugar_g": Total Sugars / Sugars (number, unit: "g").
     * "added_sugar_g": Added Sugars (number, unit: "g").
     * "total_fat_g": Total Fat (number, unit: "g").
     * "saturated_fat_g": Saturated Fat (number, unit: "g").
     * "trans_fat_g": Trans Fat (number, unit: "g").
     * "sodium_mg": Sodium (number, unit: "mg").
     * "cholesterol_mg": Cholesterol (number, unit: "mg").
     * "dietary_fiber_g": Dietary Fiber (number, unit: "g").

7. Strict Panel & Bounding-Box Accuracy:
   - "bounding_box": Normalized [ymin, xmin, ymax, xmax] coordinates on a 0 to 1000 scale strictly relative to the specific image matching "panel_source" where that text appears. Every coordinate must be within [0, 1000].
   - "panel_source": One of "front", "ingredients", "nutrition", "declaration", "unknown".
   - "confidence": Number between 0 and 1 (>= 0.85 if clearly readable; 0.5-0.74 if partially cut off or blurry).
   - "status": "ok" if clearly readable, or "uncertain" if partially cut off / low legibility.

8. Return ONLY a single valid JSON object matching this schema:
{
  "detected_panels": ["front", "ingredients", "nutrition", "declaration"],
  "product_summary": {
    "product_name": "Product Name or null",
    "brand": "Brand Name or null",
    "category": "Category or null",
    "veg_non_veg": "veg"
  },
  "fields": [
    {
      "key": "product_name",
      "value": "Exact text from label",
      "unit": null,
      "confidence": 0.95,
      "status": "ok",
      "panel_source": "front",
      "bounding_box": [120, 180, 210, 820]
    }
  ]
}`;

function sanitizeBoundingBox(rawBox: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(rawBox) || rawBox.length !== 4) return undefined;
  const nums = rawBox.map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const clamp = (v: number) => Math.max(0, Math.min(1000, Math.round(v)));
  const ymin = clamp(nums[0]);
  const xmin = clamp(nums[1]);
  const ymax = clamp(Math.max(nums[0], nums[2]));
  const xmax = clamp(Math.max(nums[1], nums[3]));
  return [ymin, xmin, ymax, xmax];
}

function parseGeminiJson(responseText: string): unknown {
  const stripped = responseText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();

  try {
    return JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1));
    }
    throw new Error("Gemini returned non-JSON output during packaging extraction.");
  }
}

function deduplicateCanonicalFields(fields: ExtractedFieldResult[]): ExtractedFieldResult[] {
  const byKey = new Map<string, ExtractedFieldResult>();
  for (const field of fields) {
    const key = canonicalizeFieldKey(field.key);
    const normalized: ExtractedFieldResult = {
      ...field,
      key,
      bounding_box: sanitizeBoundingBox(field.bounding_box),
    };
    const existing = byKey.get(key);
    if (!existing || normalized.confidence > existing.confidence) {
      byKey.set(key, normalized);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Resilient normalizer that maps various JSON output shapes from LLMs into standard ExtractionResponse.
 */
export function normalizeGeminiOutput(raw: any, titleHint?: string): ExtractionResponse {
  let detectedPanels: ("front" | "ingredients" | "nutrition" | "declaration")[] = ["front"];
  const productSummary = {
    product_name: titleHint || null,
    brand: null as string | null,
    category: null as string | null | undefined,
    veg_non_veg: "uncertain" as "veg" | "non_veg" | "uncertain" | "missing",
  };
  let rawFields: any[] = [];

  if (Array.isArray(raw)) {
    rawFields = raw;
  } else if (raw && typeof raw === "object") {
    if (Array.isArray(raw.detected_panels)) {
      detectedPanels = raw.detected_panels.filter((p: string) =>
        ["front", "ingredients", "nutrition", "declaration"].includes(p)
      );
      if (detectedPanels.length === 0) detectedPanels = ["front"];
    }

    if (raw.product_summary && typeof raw.product_summary === "object") {
      productSummary.product_name = raw.product_summary.product_name || productSummary.product_name;
      productSummary.brand = raw.product_summary.brand || null;
      productSummary.category = raw.product_summary.category || null;
      const v = String(raw.product_summary.veg_non_veg || "").toLowerCase();
      if (v.includes("non") || v === "non_veg") productSummary.veg_non_veg = "non_veg";
      else if (v.includes("veg")) productSummary.veg_non_veg = "veg";
      else if (v === "missing") productSummary.veg_non_veg = "missing";
      else productSummary.veg_non_veg = "uncertain";
    }

    if (Array.isArray(raw.fields)) {
      rawFields = raw.fields;
    } else if (raw.data && Array.isArray(raw.data.fields)) {
      rawFields = raw.data.fields;
    } else if (Array.isArray(raw.extracted_fields)) {
      rawFields = raw.extracted_fields;
    } else {
      const ignoredKeys = new Set(["detected_panels", "product_summary", "success", "ok", "error", "message"]);
      rawFields = Object.entries(raw)
        .filter(([k]) => !ignoredKeys.has(k))
        .map(([k, v]) => {
          if (v && typeof v === "object" && !Array.isArray(v) && "value" in v) {
            return { key: k, ...(v as object) };
          }
          return {
            key: k,
            value: v != null ? (typeof v === "object" ? JSON.stringify(v) : String(v)) : null,
            confidence: 0.85,
            status: v != null ? "ok" : "missing",
            panel_source:
              k.includes("sugar") || k.includes("energy") || k.includes("fat") || k.includes("sodium") || k.includes("protein")
                ? "nutrition"
                : k.includes("ingredient") || k.includes("allergen")
                  ? "ingredients"
                  : k.includes("mrp") || k.includes("fssai") || k.includes("expiry") || k.includes("date") || k.includes("batch")
                    ? "declaration"
                    : "front",
          };
        });
    }
  }

  const fields = deduplicateCanonicalFields(
    rawFields
      .map((f: any) => {
        const key = canonicalizeFieldKey(String(f.key || f.name || "field"));
        const rawVal = f.value ?? f.val;
        const value = rawVal != null ? (typeof rawVal === "object" ? JSON.stringify(rawVal) : String(rawVal)) : null;
        const unit = f.unit ? String(f.unit) : null;
        const confidence =
          typeof f.confidence === "number" && !isNaN(f.confidence)
            ? Math.max(0, Math.min(1, f.confidence))
            : value
              ? 0.85
              : 0;
        const rawStatus = String(f.status || "").toLowerCase();
        const status: "ok" | "uncertain" | "missing" =
          rawStatus === "ok" || rawStatus === "uncertain" || rawStatus === "missing"
            ? rawStatus
            : value
              ? "ok"
              : "missing";
        const rawPanel = String(f.panel_source || f.panel || "").toLowerCase();
        const panel_source: "front" | "ingredients" | "nutrition" | "declaration" | "unknown" =
          rawPanel === "front" || rawPanel === "ingredients" || rawPanel === "nutrition" || rawPanel === "declaration"
            ? rawPanel
            : "unknown";

        return {
          key,
          value,
          unit,
          confidence,
          status,
          panel_source,
          bounding_box: sanitizeBoundingBox(f.bounding_box),
        };
      })
      .filter((f) => f.value !== null && f.value.trim() !== "" && f.status !== "missing")
  );

  if (productSummary.product_name && !fields.some((f) => f.key === "product_name")) {
    fields.unshift({
      key: "product_name",
      value: productSummary.product_name,
      unit: null,
      confidence: 0.95,
      status: "ok",
      panel_source: "front",
      bounding_box: undefined,
    });
  }
  if (productSummary.brand && !fields.some((f) => f.key === "brand")) {
    fields.unshift({
      key: "brand",
      value: productSummary.brand,
      unit: null,
      confidence: 0.95,
      status: "ok",
      panel_source: "front",
      bounding_box: undefined,
    });
  }

  return {
    detected_panels: detectedPanels,
    product_summary: productSummary,
    fields,
  };
}

/**
 * Extracts packaging details using Gemini Vision API.
 * Never substitutes mock or dummy data.
 */
export async function extractWithGemini(
  images: ImageInput[],
  titleHint?: string
): Promise<ExtractionResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    throw new GeminiConfigError(
      "GEMINI_API_KEY is not configured in .env.local. Please provide a valid Google AI Studio Gemini API key.",
      422
    );
  }

  if (images.length === 0) {
    throw new GeminiConfigError("No packaging images were provided for extraction.", 400);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });

    const parts: any[] = [];

    for (let idx = 0; idx < images.length; idx++) {
      const img = images[idx];
      const hint = img.panelHint || "full_pack";
      const targetPanel = hint === "full_pack" ? "front" : hint;
      parts.push({
        text: `IMAGE ${idx + 1} — PANEL HINT: ${hint} (use panel_source="${targetPanel}" for fields read from this image unless clearly from another panel)`,
      });
      parts.push({
        inlineData: {
          mimeType: img.mimeType || "image/jpeg",
          data: img.buffer.toString("base64"),
        },
      });
    }

    parts.push({
      text: `Context Hint / Title: "${titleHint || "Packaged Food Product"}".\n\nThoroughly inspect every corner and orientation (including 90°/270° rotated side panels and dot-matrix inkjet stamps) of the packaging image(s) attached above. Read all visible printed text, stylized front-pack brand logos, flavor names, nutrition table rows, ingredients, barcodes, QR text, and statutory declarations. Return ONLY the single valid JSON object for fields that are actually visible.`,
    });

    const contents = [{ role: "user", parts }];

    const candidateModels = getCandidateGeminiModels();
    const MODEL_ATTEMPT_TIMEOUT_MS = 25_000;
    const extractStartMs = Date.now();
    let winningModel: string | undefined;
    let responseText = "";
    const modelErrors: string[] = [];
    let primaryError: { status?: number; message: string } | null = null;
    let sawRateLimit = false;
    let sawOverload = false;
    let sawInvalidArg = false;

    for (const modelName of candidateModels) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const response = await Promise.race([
            ai.models.generateContent({
              model: modelName,
              contents,
              config: {
                systemInstruction: SYSTEM_INSTRUCTION,
                responseMimeType: "application/json",
                temperature: 0.1,
                maxOutputTokens: 8192,
              },
            }),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error(`Model ${modelName} timed out after ${MODEL_ATTEMPT_TIMEOUT_MS}ms`)),
                MODEL_ATTEMPT_TIMEOUT_MS
              )
            ),
          ]);

          responseText = response.text?.trim() || "";
          if (responseText) {
            winningModel = modelName;
            break;
          }
          const emptyMsg = `[${modelName}]: Empty response body`;
          modelErrors.push(emptyMsg);
          if (!primaryError) primaryError = { message: emptyMsg };
          break;
        } catch (callErr: any) {
          const status = callErr?.status;
          const errMsg = String(callErr?.message || "Unknown Gemini API error");
          const formatted = `[${modelName}]: ${status ?? "ERR"} ${errMsg}`;

          // Fail fast on authentication / invalid API key errors
          if (
            status === 401 ||
            status === 403 ||
            /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i.test(errMsg)
          ) {
            throw new GeminiConfigError(
              `Gemini API authentication failed (${formatted})`,
              422
            );
          }

          const isNotFound = status === 404 || /NOT_FOUND/i.test(errMsg);
          const isTransient =
            !isNotFound &&
            (status === 503 ||
              status === 429 ||
              errMsg.includes("503") ||
              errMsg.includes("429") ||
              errMsg.includes("high demand") ||
              errMsg.includes("UNAVAILABLE"));

          if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(errMsg)) {
            sawRateLimit = true;
          }
          if (status === 503 || /high demand|UNAVAILABLE|503/i.test(errMsg)) {
            sawOverload = true;
          }
          if (status === 400 || /INVALID_ARGUMENT/i.test(errMsg)) {
            sawInvalidArg = true;
          }

          if (isTransient && attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 800));
            continue;
          }

          modelErrors.push(formatted);
          if (!primaryError) {
            primaryError = { status, message: formatted };
          }
          break;
        }
      }

      if (responseText) break;
    }

    if (!responseText) {
      const errorSummary = modelErrors.join(" | ") || "Empty response received from Gemini Vision models";
      if (sawInvalidArg && primaryError?.status === 400) {
        throw new GeminiConfigError(
          `Gemini rejected the image or request payload: ${errorSummary}`,
          422
        );
      }
      if (sawRateLimit && !sawOverload) {
        throw new Error(
          `Gemini Free Tier rate limit reached. Please wait 20–30 seconds and try again. Details: ${errorSummary}`
        );
      }
      if (sawOverload) {
        throw new Error(
          `Gemini Vision models are temporarily overloaded. Details: ${errorSummary}`
        );
      }
      throw new Error(`Gemini Vision extraction failed: ${errorSummary}`);
    }

    const parsed = parseGeminiJson(responseText);

    const validated = ExtractionResponseSchema.safeParse(parsed);
    if (validated.success) {
      const scannedFields = deduplicateCanonicalFields(
        validated.data.fields.filter(
          (f) => f.value !== null && String(f.value).trim() !== "" && f.status !== "missing"
        )
      );

      if (validated.data.product_summary.product_name && !scannedFields.some((f) => f.key === "product_name")) {
        scannedFields.unshift({
          key: "product_name",
          value: validated.data.product_summary.product_name,
          unit: null,
          confidence: 0.95,
          status: "ok",
          panel_source: "front",
        });
      }
      if (validated.data.product_summary.brand && !scannedFields.some((f) => f.key === "brand")) {
        scannedFields.unshift({
          key: "brand",
          value: validated.data.product_summary.brand,
          unit: null,
          confidence: 0.95,
          status: "ok",
          panel_source: "front",
        });
      }

      return {
        ok: true,
        result: {
          ...validated.data,
          fields: scannedFields,
        },
        fields: scannedFields,
        detected_panels: validated.data.detected_panels,
        product_summary: validated.data.product_summary,
        model: winningModel,
        latencyMs: Date.now() - extractStartMs,
        message:
          scannedFields.length === 0
            ? "No readable packaging text or declared fields detected in the image."
            : undefined,
      };
    }

    console.warn("Zod validation notice on Gemini output:", validated.error.issues);
    const normalized = normalizeGeminiOutput(parsed, titleHint);

    return {
      ok: true,
      result: normalized,
      fields: normalized.fields,
      detected_panels: normalized.detected_panels,
      product_summary: normalized.product_summary,
      model: winningModel,
      latencyMs: Date.now() - extractStartMs,
      message:
        normalized.fields.length === 0
          ? "No readable packaging text or declared fields detected in the image."
          : undefined,
    };
  } catch (err: any) {
    if (err instanceof GeminiConfigError) {
      throw err;
    }
    console.error("Gemini Vision extraction error:", err);
    throw new Error(err.message || "Gemini packaging extraction failed");
  }
}
