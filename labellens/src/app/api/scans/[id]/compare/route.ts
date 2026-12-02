import { readEvidence } from "@/core/customer/evidence";
import { nutritionComparison } from "@/core/customer/labelTools";
import { validateGs1BarcodeChecksum } from "@/core/fieldCanonical";
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { supabaseAdmin, supabaseUser } from "@/lib/supabaseServer";

interface FieldItem {
  key: string;
  value: string | null;
  unit?: string | null;
}

function parseNumeric(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^<\s*/, "").trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function findField(fields: FieldItem[], ...keys: string[]): string | null {
  for (const k of keys) {
    const f = fields.find((x) => x.key.toLowerCase() === k.toLowerCase() && x.value);
    if (f?.value) return f.value.trim();
  }
  return null;
}

function extractFatHighlight(ingredients?: string | null): string {
  if (!ingredients) return "Not declared on scanned panels";
  const lower = ingredients.toLowerCase();
  const oils: string[] = [];
  if (lower.includes("palmolein") || lower.includes("palm oil") || lower.includes("palm")) {
    oils.push("Palm / Palmolein Oil");
  }
  if (lower.includes("sunflower")) oils.push("Sunflower Oil");
  if (lower.includes("rice bran")) oils.push("Rice Bran Oil");
  if (lower.includes("coconut")) oils.push("Coconut Oil");
  if (lower.includes("cocoa butter")) oils.push("Cocoa Butter");
  if (lower.includes("hydrogenated")) oils.push("Hydrogenated Vegetable Fat");
  if (lower.includes("vegetable oil")) oils.push("Edible Vegetable Oil");
  return oils.length > 0 ? Array.from(new Set(oils)).join(", ") : "See ingredient list";
}

async function fetchOpenFoodFactsProduct(barcode: string | null, query: string) {
  // 1. Try direct barcode lookup first
  if (barcode) {
    const cleanBarcode = barcode.replace(/[^0-9]/g, "");
    if (cleanBarcode.length >= 8) {
      try {
        const res = await fetch(
          `https://world.openfoodfacts.org/api/v2/product/${cleanBarcode}.json`,
          { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "LabelLens-India/1.0" } }
        );
        if (res.ok) {
          const data = await res.json();
          if (data?.status === 1 && data?.product) {
            return data.product;
          }
        }
      } catch {
        // Continue to search fallback
      }
    }
  }

  // 2. Search UK/EU counterpart on Open Food Facts
  if (query.trim()) {
    const searchUrls = [
      `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
        query
      )}&search_simple=1&action=process&json=1&page_size=5&tagtype_0=countries&tag_contains_0=contains&tag_0=united-kingdom`,
      `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
        query
      )}&search_simple=1&action=process&json=1&page_size=5`,
    ];

    for (const url of searchUrls) {
      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(8000),
          headers: { "User-Agent": "LabelLens-India/1.0" },
        });
        if (!res.ok) continue;
        const data = await res.json();
        const products: any[] = data?.products || [];
        const match = products.find(
          (p) =>
            p?.product_name &&
            p?.nutriments &&
            (p.nutriments["sugars_100g"] != null ||
              p.nutriments["energy-kcal_100g"] != null ||
              p.nutriments["sodium_100g"] != null ||
              p.nutriments["salt_100g"] != null)
        );
        if (match) return match;
      } catch {
        // Try next search URL
      }
    }
  }

  return null;
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const counterpartBarcode=typeof body?.counterpartBarcode==="string"?body.counterpartBarcode.trim():"";
  if(counterpartBarcode&&!validateGs1BarcodeChecksum(counterpartBarcode).valid)return NextResponse.json({error:"Enter a valid counterpart EAN / UPC barcode."},{status:400});
  const clientFields = Array.isArray(body?.fields) ? (body.fields as FieldItem[]) : [];
  let scanTitle = typeof body?.title === "string" ? body.title : "";
  let fields: FieldItem[] = [];

  try {
    const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
    const { data: scanRow } = await sb
      .from("scans")
      .select("id, title, owner_id")
      .eq("id", params.id)
      .maybeSingle();

    if (scanRow) {
      if (scanRow.owner_id !== session.userId && session.role !== "inspector") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (scanRow.title) scanTitle = scanRow.title;

      const { data: dbFields } = await sb
        .from("extracted_fields")
        .select("key, value, unit")
        .eq("scan_id", params.id);

      if (dbFields && dbFields.length > 0) {
        fields = dbFields;
      }
    }
  } catch {
    // Fallback to clientFields
  }

  if (fields.length === 0 && clientFields.length > 0) {
    fields = clientFields;
  }

  const productName = findField(fields, "product_name") || scanTitle || "Scanned Indian Product";
  const brand = findField(fields, "brand");
  const barcode = findField(fields, "barcode", "ean_13", "ean13");
  const ingredients = findField(fields, "ingredients");
  const evidence=readEvidence(fields.map((f,index)=>({...f,id:String(index),unit:f.unit??null,confidence:null,status:"uncertain"})),productName).evidence;
  const normalized=nutritionComparison(evidence);
  const sugarVal=normalized?.sugar??null,sodiumVal=normalized?.sodium??null,satFatVal=normalized?.saturated??null,energyVal=normalized?.energy??null;

  const indianProduct = {
    market: "India (Domestic Scan)",
    title: productName,
    servingSize: evidence.basis === "unknown" ? "Unconfirmed label basis" : evidence.basis === "100ml" ? "100ml" : "100g",
    sugarPer100g: sugarVal !== null ? `${sugarVal}g` : "Not declared",
    saltOrSodium:
      sodiumVal !== null
        ? `Sodium: ${sodiumVal}mg (~${((sodiumVal * 2.54) / 1000).toFixed(2)}g salt eq.)`
        : "Not declared",
    saturatedFat: satFatVal !== null ? `${satFatVal}g` : "Not declared",
    energyKcal: energyVal !== null ? `${energyVal} kcal` : "Not declared",
    palmOilOrFat: extractFatHighlight(ingredients),
    ingredients: ingredients || "Not extracted",
  };

  const searchQuery = [brand, productName].filter(Boolean).join(" ").trim();
  const offProduct = await fetchOpenFoodFactsProduct(counterpartBarcode||barcode,counterpartBarcode?"":searchQuery);

  if (!offProduct) {
    return NextResponse.json({
      scanId: params.id,
      matched: false,
      indianProduct,
      internationalCounterpart: null,
      factualDifferences: [],
      message:
        "No matching international counterpart was found in the Open Food Facts database for this barcode or product name.",
      disclaimer:
        "Factual differences only for consumer information. Not a certification, quality verdict, or legal evaluation.",
    });
  }

  const nutriments = offProduct.nutriments || {};
  const offSugar =
    typeof nutriments["sugars_100g"] === "number" ? Number(nutriments["sugars_100g"].toFixed(1)) : null;
  const offSatFat =
    typeof nutriments["saturated-fat_100g"] === "number"
      ? Number(nutriments["saturated-fat_100g"].toFixed(1))
      : null;
  const offSodiumMg =
    typeof nutriments["sodium_100g"] === "number"
      ? Math.round(nutriments["sodium_100g"] * 1000)
      : typeof nutriments["salt_100g"] === "number"
        ? Math.round((nutriments["salt_100g"] * 1000) / 2.54)
        : null;
  const offSaltG =
    typeof nutriments["salt_100g"] === "number"
      ? Number(nutriments["salt_100g"].toFixed(2))
      : offSodiumMg !== null
        ? Number(((offSodiumMg * 2.54) / 1000).toFixed(2))
        : null;
  const offEnergy =
    typeof nutriments["energy-kcal_100g"] === "number"
      ? Math.round(nutriments["energy-kcal_100g"])
      : null;

  const offIngredients: string | null =
    offProduct.ingredients_text_en || offProduct.ingredients_text || null;

  const factualDifferences: {
    metric: string;
    india: string;
    international: string;
    delta: string;
  }[] = [];

  if (sugarVal !== null || offSugar !== null) {
    const delta =
      sugarVal !== null && offSugar !== null
        ? `${sugarVal - offSugar >= 0 ? "+" : ""}${(sugarVal - offSugar).toFixed(1)}g per 100g`
        : "Comparison partial";
    factualDifferences.push({
      metric: "Total Sugar per 100g",
      india: sugarVal !== null ? `${sugarVal}g (~${(sugarVal / 4).toFixed(1)} tsp)` : "Not declared",
      international: offSugar !== null ? `${offSugar}g (~${(offSugar / 4).toFixed(1)} tsp)` : "Not declared",
      delta,
    });
  }

  if (sodiumVal !== null || offSodiumMg !== null) {
    const delta =
      sodiumVal !== null && offSodiumMg !== null
        ? `${sodiumVal - offSodiumMg >= 0 ? "+" : ""}${Math.round(sodiumVal - offSodiumMg)}mg Sodium per 100g`
        : "Comparison partial";
    factualDifferences.push({
      metric: "Sodium / Salt Equivalent",
      india:
        sodiumVal !== null
          ? `${sodiumVal}mg (~${((sodiumVal * 2.54) / 1000).toFixed(2)}g salt eq.)`
          : "Not declared",
      international:
        offSodiumMg !== null
          ? `${offSodiumMg}mg (~${offSaltG ?? "—"}g salt)`
          : "Not declared",
      delta,
    });
  }

  if (satFatVal !== null || offSatFat !== null) {
    const delta =
      satFatVal !== null && offSatFat !== null
        ? `${satFatVal - offSatFat >= 0 ? "+" : ""}${(satFatVal - offSatFat).toFixed(1)}g per 100g`
        : "Comparison partial";
    factualDifferences.push({
      metric: "Saturated Fat per 100g",
      india: satFatVal !== null ? `${satFatVal}g` : "Not declared",
      international: offSatFat !== null ? `${offSatFat}g` : "Not declared",
      delta,
    });
  }

  if (energyVal !== null || offEnergy !== null) {
    const delta =
      energyVal !== null && offEnergy !== null
        ? `${energyVal - offEnergy >= 0 ? "+" : ""}${energyVal - offEnergy} kcal per 100g`
        : "Comparison partial";
    factualDifferences.push({
      metric: "Energy per 100g",
      india: energyVal !== null ? `${energyVal} kcal` : "Not declared",
      international: offEnergy !== null ? `${offEnergy} kcal` : "Not declared",
      delta,
    });
  }

  factualDifferences.push({
    metric: "Fat Source / Vegetable Oil",
    india: indianProduct.palmOilOrFat,
    international: extractFatHighlight(offIngredients),
    delta:
      indianProduct.palmOilOrFat === extractFatHighlight(offIngredients)
        ? "Matching oil base"
        : "Different oil/fat declarations",
  });

  const internationalCounterpart = {
    market: offProduct.countries || "International (Open Food Facts)",
    title: offProduct.product_name || productName,
    servingSize: "100g",
    sugarPer100g: offSugar !== null ? `${offSugar}g` : "Not declared",
    saltOrSodium:
      offSodiumMg !== null
        ? `Sodium: ${offSodiumMg}mg (~${offSaltG ?? "—"}g Salt)`
        : "Not declared",
    saturatedFat: offSatFat !== null ? `${offSatFat}g` : "Not declared",
    energyKcal: offEnergy !== null ? `${offEnergy} kcal` : "Not declared",
    palmOilOrFat: extractFatHighlight(offIngredients),
    additives: Array.isArray(offProduct.additives_tags)
      ? offProduct.additives_tags.map((t: string) => t.replace(/^en:/, "").toUpperCase())
      : [],
    sourceDatabase: "Open Food Facts (Live API)",
    sourceUrl: offProduct.url || `https://world.openfoodfacts.org/product/${offProduct.code || ""}`,
  };

  return NextResponse.json({
    scanId: params.id,
    matched: true,
    indianProduct,
    internationalCounterpart,
    factualDifferences,
    disclaimer:
      "Factual differences only for consumer information. Not a certification, quality verdict, or legal evaluation. Recipes may legitimately vary according to regional climate, ingredient sourcing, and taste profiles.",
  });
}
