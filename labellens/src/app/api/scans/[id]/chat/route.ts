import { NextResponse, type NextRequest } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { getSession } from "@/lib/auth";
import { supabaseAdmin, supabaseUser } from "@/lib/supabaseServer";
import { getCandidateGeminiModels } from "@/core/geminiExtractor";

interface FieldItem {
  key: string;
  value: string | null;
  unit?: string | null;
  panel_source?: string | null;
}

interface Citation {
  fieldKey: string;
  panel: string;
  snippet: string;
}

function parseNumeric(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^<\s*/, "").trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function panelLabel(panel?: string | null, key?: string): string {
  const p = (panel || "").toLowerCase();
  if (p === "nutrition" || /sugar|sodium|fat|energy|protein|carb|fiber|cholesterol/i.test(key || "")) {
    return "Nutrition Panel";
  }
  if (p === "ingredients" || /ingredient|allergen/i.test(key || "")) {
    return "Ingredients Panel";
  }
  if (p === "declaration" || /mrp|fssai|batch|mfg|expiry|best_before|manufacturer|customer_care/i.test(key || "")) {
    return "Declarations Panel";
  }
  return "Front Panel";
}

function buildDeterministicFallback(query: string, fields: FieldItem[], productTitle: string): {
  reply: string;
  citations: Citation[];
} {
  const q = query.toLowerCase();
  const findVal = (...keys: string[]) => {
    for (const k of keys) {
      const f = fields.find((x) => x.key.toLowerCase() === k.toLowerCase() && x.value);
      if (f) return f;
    }
    return undefined;
  };

  if (q.includes("palm oil") || q.includes("oil") || q.includes("fat") || q.includes("ingredient")) {
    const ing = findVal("ingredients");
    const sat = findVal("saturated_fat_g");
    const trans = findVal("trans_fat_g");
    if (!ing && !sat && !trans) {
      return {
        reply: `No ingredient or fat fields were extracted for "${productTitle}". Please capture the Ingredients or Nutrition panel to inspect oils and fats.`,
        citations: [],
      };
    }
    const citations: Citation[] = [];
    const parts: string[] = [];
    if (ing?.value) {
      const hasPalm = /palm|palmolein/i.test(ing.value);
      parts.push(
        hasPalm
          ? `The ingredient declaration lists palm-derived oil/fat: "${ing.value}".`
          : `The ingredient declaration does not mention palm oil. Printed ingredients: "${ing.value}".`
      );
      citations.push({ fieldKey: ing.key, panel: "Ingredients Panel", snippet: ing.value });
    }
    if (sat?.value) {
      parts.push(`Saturated fat is declared as ${sat.value}${sat.unit ? ` ${sat.unit}` : "g"}.`);
      citations.push({ fieldKey: sat.key, panel: "Nutrition Panel", snippet: `${sat.value}${sat.unit || "g"}` });
    }
    if (trans?.value) {
      parts.push(`Trans fat is declared as ${trans.value}${trans.unit ? ` ${trans.unit}` : "g"}.`);
      citations.push({ fieldKey: trans.key, panel: "Nutrition Panel", snippet: `${trans.value}${trans.unit || "g"}` });
    }
    return { reply: parts.join(" "), citations };
  }

  if (q.includes("sugar") || q.includes("sweet") || q.includes("teaspoon")) {
    const sugar = findVal("total_sugar_g", "sugar_per_100g", "added_sugar_g");
    if (!sugar?.value) {
      return {
        reply: `Total sugar was not detected in the extracted fields for "${productTitle}".`,
        citations: [],
      };
    }
    const g = parseNumeric(sugar.value);
    const tsp = g !== null ? (g / 4).toFixed(1) : null;
    return {
      reply:
        tsp !== null
          ? `The nutrition table declares ${sugar.value}${sugar.unit ? ` ${sugar.unit}` : "g"} (${sugar.key}). At 4.0g per level household teaspoon, that equals approximately ${tsp} teaspoons.`
          : `The nutrition table declares ${sugar.value} for ${sugar.key}.`,
      citations: [
        {
          fieldKey: sugar.key,
          panel: "Nutrition Panel",
          snippet: `${sugar.key}: ${sugar.value}${sugar.unit ? ` ${sugar.unit}` : ""}`,
        },
      ],
    };
  }

  if (q.includes("salt") || q.includes("sodium")) {
    const sodium = findVal("sodium_mg", "sodium_per_100g");
    if (!sodium?.value) {
      return {
        reply: `Sodium was not detected in the extracted fields for "${productTitle}".`,
        citations: [],
      };
    }
    const mg = parseNumeric(sodium.value);
    const saltG = mg !== null ? ((mg * 2.54) / 1000).toFixed(2) : null;
    return {
      reply:
        saltG !== null
          ? `The label declares ${sodium.value}${sodium.unit || "mg"} of sodium. Elemental sodium is not identical to table salt (NaCl): ${mg}mg of sodium corresponds to approximately ${saltG}g of salt equivalent.`
          : `The label declares ${sodium.value} for ${sodium.key}.`,
      citations: [
        {
          fieldKey: sodium.key,
          panel: "Nutrition Panel",
          snippet: `${sodium.value}${sodium.unit || "mg"}`,
        },
      ],
    };
  }

  const summaryFields = fields.filter((f) => f.value).slice(0, 4);
  if (summaryFields.length === 0) {
    return {
      reply: `No extracted label fields are available yet for "${productTitle}".`,
      citations: [],
    };
  }
  return {
    reply: `Here are the extracted declarations for "${productTitle}": ${summaryFields
      .map((f) => `${f.key}=${f.value}${f.unit ? ` ${f.unit}` : ""}`)
      .join("; ")}.`,
    citations: summaryFields.map((f) => ({
      fieldKey: f.key,
      panel: panelLabel(f.panel_source, f.key),
      snippet: `${f.value}${f.unit ? ` ${f.unit}` : ""}`,
    })),
  };
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const message = String(body?.message || "").trim();
    const clientFields = Array.isArray(body?.fields) ? (body.fields as FieldItem[]) : [];

    if (!message) {
      return NextResponse.json({ error: "Question message is required." }, { status: 400 });
    }

    // Safety guard for medical / legal counsel queries
    const lowerQ = message.toLowerCase();
    if (
      /\b(medical advice|diagnose|diagnosis|cure|treat disease|prescribe|sue|lawsuit|legal counsel)\b/i.test(
        lowerQ
      )
    ) {
      return NextResponse.json({
        reply:
          "I can only explain and calculate facts directly extracted from this product's packaging label. I cannot provide medical diagnosis, treatment advice, or legal counsel. Please consult a qualified healthcare professional or legal authority.",
        citations: [],
        timestamp: new Date().toISOString(),
        disclaimer:
          "Answers are grounded strictly in the scanned label record and deterministic math. Not medical or legal advice.",
      });
    }

    // Load scan & extracted_fields from Supabase (with client fields fallback for offline/local-only scans)
    let productTitle = String(body?.productName || "Scanned Food Product");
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
        if (scanRow.title) productTitle = scanRow.title;

        const { data: dbFields } = await sb
          .from("extracted_fields")
          .select("key, value, unit")
          .eq("scan_id", params.id);

        if (dbFields && dbFields.length > 0) {
          fields = dbFields.map((f) => ({
            key: f.key,
            value: f.value,
            unit: f.unit,
          }));
        }
      }
    } catch {
      // Fallback to clientFields below
    }

    if (fields.length === 0 && clientFields.length > 0) {
      fields = clientFields.filter((f) => f && f.key);
    }

    // Deterministic math pre-calculations
    const sugarField = fields.find(
      (f) => f.key.toLowerCase() === "total_sugar_g" || f.key.toLowerCase().includes("sugar")
    );
    const sodiumField = fields.find((f) => f.key.toLowerCase().includes("sodium"));
    const sugarNum = parseNumeric(sugarField?.value);
    const sodiumNum = parseNumeric(sodiumField?.value);

    const deterministicContext = [
      sugarNum !== null ? `Computed Sugar Teaspoons (4g/tsp): ~${(sugarNum / 4).toFixed(1)} tsp` : null,
      sodiumNum !== null
        ? `Computed Salt Equivalent (Sodium mg * 2.54 / 1000): ~${((sodiumNum * 2.54) / 1000).toFixed(2)} g`
        : null,
    ]
      .filter(Boolean)
      .join("\n");

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (apiKey && fields.length > 0) {
      const candidateModels = getCandidateGeminiModels();
      const ai = new GoogleGenAI({ apiKey });

      const serializedFields = JSON.stringify(
        fields
          .filter((f) => f.value !== null && String(f.value).trim() !== "")
          .map((f) => ({
            key: f.key,
            value: f.value,
            unit: f.unit || null,
            panel: panelLabel(f.panel_source, f.key),
          }))
      );

      const prompt = `You are LabelLens Grounded Consumer Assistant.
Answer the user's question strictly and exclusively using the extracted label fields for "${productTitle}" below.
Do NOT invent any numbers, ingredients, or product names not present in the extracted fields. If a requested detail is absent, state clearly that it was not detected on the scanned label.
Never give medical diagnoses or legal verdicts.

Extracted Label Fields:
${serializedFields}

${deterministicContext ? `Deterministic Calculations:\n${deterministicContext}\n` : ""}
User Question: "${message}"

Return ONLY a valid JSON object:
{
  "reply": "Clear, concise factual answer citing only the label data above.",
  "citations": [
    { "fieldKey": "exact_key", "panel": "Panel Name", "snippet": "exact value snippet" }
  ]
}`;

      const chatModelErrors: string[] = [];
      for (const model of candidateModels) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            config: {
              responseMimeType: "application/json",
              temperature: 0.1,
              maxOutputTokens: 1024,
            },
          });

          const text = response.text?.trim() || "";
          const stripped = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
          const start = stripped.indexOf("{");
          const end = stripped.lastIndexOf("}");
          const parsed = JSON.parse(
            start !== -1 && end > start ? stripped.slice(start, end + 1) : stripped
          );

          if (parsed && typeof parsed.reply === "string" && parsed.reply.trim()) {
            const validCitations: Citation[] = Array.isArray(parsed.citations)
              ? parsed.citations
                  .filter((c: any) => c && c.fieldKey && c.snippet)
                  .map((c: any) => ({
                    fieldKey: String(c.fieldKey),
                    panel: String(c.panel || panelLabel(undefined, String(c.fieldKey))),
                    snippet: String(c.snippet),
                  }))
              : [];

            return NextResponse.json({
              reply: parsed.reply.trim(),
              citations: validCitations,
              timestamp: new Date().toISOString(),
              disclaimer:
                "Answers are grounded strictly in the scanned label record and deterministic math. Not medical or legal advice.",
            });
          }
          chatModelErrors.push(`[${model}]: Empty or invalid reply payload`);
        } catch (aiErr: any) {
          chatModelErrors.push(`[${model}]: ${aiErr?.status ?? "ERR"} ${aiErr?.message || aiErr}`);
        }
      }
      if (chatModelErrors.length > 0) {
        console.warn("Gemini grounded chat fallback triggered:", chatModelErrors.join(" | "));
      }
    }

    const fallback = buildDeterministicFallback(message, fields, productTitle);
    return NextResponse.json({
      reply: fallback.reply,
      citations: fallback.citations,
      timestamp: new Date().toISOString(),
      disclaimer:
        "Answers are grounded strictly in the scanned label record and deterministic math. Not medical or legal advice.",
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Chat failed" }, { status: 400 });
  }
}
