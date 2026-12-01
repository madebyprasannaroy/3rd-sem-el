import { NextResponse, type NextRequest } from "next/server";
import crypto from "node:crypto";
import { getSession } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabaseServer";

export interface ComplianceRuleItem {
  id: string;
  name: string;
  legal_source: string;
  category: "Legal Metrology" | "FSSAI Packaging" | "Nutritional Labeling";
  status: "active" | "draft" | "deprecated";
  version: string;
  effective_from: string;
  severity: "CRITICAL" | "MAJOR" | "ADVISORY";
  description: string;
  required_fields: string[];
  last_modified_by: string;
}

const DEFAULT_RULES: ComplianceRuleItem[] = [
  {
    id: "LM-RULE-01",
    name: "Net Quantity Standardized Units",
    legal_source: "Legal Metrology (Packaged Commodities) Rules, 2011 - Rule 12",
    category: "Legal Metrology",
    status: "active",
    version: "2024.1",
    effective_from: "2024-01-01",
    severity: "CRITICAL",
    description:
      "Net quantity must be declared in metric units (g, kg, ml, l) with appropriate numeral and letter size proportional to area of principal display panel.",
    required_fields: ["net_quantity", "unit"],
    last_modified_by: "Govt Inspector ID #409",
  },
  {
    id: "LM-RULE-02",
    name: "Maximum Retail Price (MRP) Declaration",
    legal_source: "Legal Metrology (Packaged Commodities) Rules, 2011 - Rule 6(1)(e)",
    category: "Legal Metrology",
    status: "active",
    version: "2024.1",
    effective_from: "2024-01-01",
    severity: "CRITICAL",
    description:
      "MRP must be declared clearly with prefix 'MRP Rs.' or 'MRP ₹' inclusive of all taxes, with unit sale price where applicable.",
    required_fields: ["mrp"],
    last_modified_by: "Govt Inspector ID #409",
  },
  {
    id: "FSSAI-RULE-01",
    name: "Vegetarian / Non-Vegetarian Logo",
    legal_source: "FSSAI (Packaging and Labelling) Regulations, 2011 - Clause 2.2.2(4)",
    category: "FSSAI Packaging",
    status: "active",
    version: "2024.1",
    effective_from: "2024-01-01",
    severity: "CRITICAL",
    description:
      "Green filled circle inside a green square for Vegetarian; Brown filled triangle inside brown square for Non-Vegetarian.",
    required_fields: ["veg_non_veg"],
    last_modified_by: "FSSAI Senior Auditor #102",
  },
  {
    id: "FSSAI-RULE-02",
    name: "Nutritional Information per 100g / per serve",
    legal_source: "FSSAI (Labelling and Display) Regulations, 2020",
    category: "Nutritional Labeling",
    status: "active",
    version: "2024.2",
    effective_from: "2024-06-01",
    severity: "MAJOR",
    description:
      "Must declare Energy (kcal), Protein (g), Carbohydrates (g), Total Sugars (g), Added Sugars (g), Total Fat (g), Saturated Fat (g), Trans Fat (g), and Sodium (mg).",
    required_fields: ["energy_kcal", "total_sugar_g", "sodium_mg"],
    last_modified_by: "FSSAI Senior Auditor #102",
  },
  {
    id: "LM-RULE-03",
    name: "Consumer Care Details & Full Manufacturer Address",
    legal_source: "Legal Metrology Rules 2011 - Rule 6(1)(f)",
    category: "Legal Metrology",
    status: "active",
    version: "2024.1",
    effective_from: "2024-01-01",
    severity: "MAJOR",
    description:
      "Name, address, telephone number, and email ID of the person or company that can be reached for consumer grievances.",
    required_fields: ["manufacturer_address", "customer_care"],
    last_modified_by: "Govt Inspector ID #409",
  },
];

function constantTimeSecretMatch(candidate: string, expected: string): boolean {
  const hashA = crypto.createHash("sha256").update(candidate).digest();
  const hashB = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const stepUpConfigured = Boolean(process.env.INSPECTOR_STEPUP_PASSWORD?.trim());

  try {
    const admin = supabaseAdmin();
    const { data, error } = await admin
      .from("compliance_rulesets")
      .select("*")
      .order("id", { ascending: true });

    if (!error && data && data.length > 0) {
      return NextResponse.json({
        activeVersion: "2024.2",
        effectiveDate: "2024-06-01",
        source: "postgres",
        stepUpConfigured,
        rules: data,
      });
    }
  } catch (err) {
    console.warn("compliance_rulesets query fallback:", err);
  }

  return NextResponse.json({
    activeVersion: "2024.2",
    effectiveDate: "2024-06-01",
    source: "default_baseline",
    stepUpConfigured,
    rules: DEFAULT_RULES,
  });
}

// POST /api/rulesets: Inspector edits or publishes a rule set with strict step-up password verification
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "inspector") {
    return NextResponse.json(
      { error: "Forbidden: Only Inspectors may govern rules" },
      { status: 403 }
    );
  }

  const expectedPassword = process.env.INSPECTOR_STEPUP_PASSWORD?.trim();
  if (!expectedPassword) {
    return NextResponse.json(
      {
        error:
          "Step-up authentication is not configured. Add INSPECTOR_STEPUP_PASSWORD=<your-secret> to .env.local and restart the Next.js server.",
      },
      { status: 503 }
    );
  }

  try {
    const body = await req.json();
    const { ruleId, stepUpPassword, updateData } = body;

    if (
      typeof stepUpPassword !== "string" ||
      !stepUpPassword ||
      !constantTimeSecretMatch(stepUpPassword, expectedPassword)
    ) {
      return NextResponse.json(
        { error: "Step-up authentication failed: Invalid inspector step-up password." },
        { status: 403 }
      );
    }

    if (!ruleId || typeof ruleId !== "string") {
      return NextResponse.json({ error: "ruleId is required." }, { status: 400 });
    }

    const admin = supabaseAdmin();
    const { data: existing, error: fetchErr } = await admin
      .from("compliance_rulesets")
      .select("*")
      .eq("id", ruleId)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json(
        {
          error: `Postgres table compliance_rulesets error (${fetchErr.message}). Apply migration 0003_security_and_full_pack.sql.`,
        },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json({ error: "Rule not found" }, { status: 404 });
    }

    const nextVersion = `${new Date().getFullYear()}.${Date.now().toString().slice(-4)}-draft`;
    const modifier = `Inspector (${session.email ?? session.userId})`;

    const patch: Record<string, any> = {
      version: nextVersion,
      last_modified_by: modifier,
      updated_at: new Date().toISOString(),
    };

    if (updateData && typeof updateData.description === "string" && updateData.description.trim()) {
      patch.description = updateData.description.trim();
    }
    if (updateData && ["active", "draft", "deprecated"].includes(updateData.status)) {
      patch.status = updateData.status;
    }

    const { data: updatedRule, error: updateErr } = await admin
      .from("compliance_rulesets")
      .update(patch)
      .eq("id", ruleId)
      .select("*")
      .single();

    if (updateErr || !updatedRule) {
      return NextResponse.json(
        { error: updateErr?.message || "Failed to update rule in Postgres" },
        { status: 500 }
      );
    }

    const { error: auditErr } = await admin.from("audit_events").insert({
      actor_id: session.userId,
      action: "rule.amended",
      target_type: "ruleset",
      detail: {
        rule_id: ruleId,
        version: nextVersion,
        status: updatedRule.status,
      },
    });
    if (auditErr) {
      console.warn("Audit log warning on rule amendment:", auditErr.message);
    }

    return NextResponse.json({ success: true, updatedRule });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Invalid request" }, { status: 400 });
  }
}
