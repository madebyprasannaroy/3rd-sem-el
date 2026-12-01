// GET & POST /api/scans/:id/anti-counterfeit: Evaluates or retrieves anti-counterfeit authenticity assessment
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { supabaseUser, supabaseAdmin } from "@/lib/supabaseServer";
import {
  evaluateAntiCounterfeit,
  type MasterTemplate,
  DEFAULT_MASTER_TEMPLATES,
} from "@/core/antiCounterfeit";

async function loadMergedTemplates(): Promise<MasterTemplate[]> {
  const admin = supabaseAdmin();
  const { data: dbTemplates } = await admin.from("product_master_templates").select("*");

  const dbMapped: MasterTemplate[] = (dbTemplates || []).map((t) => ({
    id: t.id,
    brand_name: t.brand_name,
    product_name: t.product_name,
    official_barcode: t.official_barcode,
    expected_fssai_license: t.expected_fssai_license,
    allowed_batch_regex: t.allowed_batch_regex,
    authorized_states: t.authorized_states,
    authorized_cities: t.authorized_cities,
    golden_extracted_fields: t.golden_extracted_fields || {},
  }));

  return [
    ...dbMapped,
    ...DEFAULT_MASTER_TEMPLATES.filter(
      (def) =>
        !dbMapped.some(
          (db) =>
            (db.official_barcode && db.official_barcode === def.official_barcode) ||
            ((db.brand_name || "").toLowerCase() === (def.brand_name || "").toLowerCase() &&
              (db.product_name || "").toLowerCase() === (def.product_name || "").toLowerCase())
        )
    ),
  ];
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
  const admin = supabaseAdmin();

  try {
    // 0. Verify scan exists and caller owns it (or is inspector)
    const { data: scan } = await admin
      .from("scans")
      .select("id, owner_id")
      .eq("id", params.id)
      .maybeSingle();

    if (!scan) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }
    if (scan.owner_id !== session.userId && session.role !== "inspector") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // 1. Load extracted fields & templates so checks are always populated
    const { data: fieldsData } = await sb
      .from("extracted_fields")
      .select("key, value")
      .eq("scan_id", params.id);

    const fields = (fieldsData || []).map((f) => ({ key: f.key, value: f.value }));
    const templates = await loadMergedTemplates();

    // 2. Check if an assessment log already exists in Supabase
    const { data: existingLog } = await sb
      .from("counterfeit_detection_logs")
      .select("*")
      .eq("scan_id", params.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingLog) {
      const recomputed = evaluateAntiCounterfeit(
        fields,
        { geoLocation: existingLog.geo_location || undefined },
        templates
      );

      return NextResponse.json({
        ok: true,
        assessment: {
          ...recomputed,
          authenticity_score: existingLog.authenticity_score,
          verdict: existingLog.verdict,
          flags: Array.isArray(existingLog.flags) ? existingLog.flags : recomputed.flags,
          geo_location: existingLog.geo_location ?? null,
        },
      });
    }

    // 3. Run pure evaluation and persist log
    const assessment = evaluateAntiCounterfeit(fields, {}, templates);

    const { error: insertErr } = await admin.from("counterfeit_detection_logs").insert({
      scan_id: params.id,
      authenticity_score: assessment.authenticity_score,
      verdict: assessment.verdict,
      flags: assessment.flags,
    });
    if (insertErr) {
      console.warn("Failed to insert counterfeit detection log:", insertErr.message);
    }

    return NextResponse.json({
      ok: true,
      assessment,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to run anti-counterfeit evaluation" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = supabaseAdmin();

  try {
    // 0. Enforce scan ownership or inspector role
    const { data: scan } = await admin
      .from("scans")
      .select("id, owner_id")
      .eq("id", params.id)
      .maybeSingle();

    if (scan && scan.owner_id !== session.userId && session.role !== "inspector") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!scan && session.role !== "inspector") {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const { barcode, batchNumber, geoLocation, fields: bodyFields } = body;

    let fields = bodyFields;

    if (!fields || !Array.isArray(fields) || fields.length === 0) {
      const { data: fieldsData } = await admin
        .from("extracted_fields")
        .select("key, value")
        .eq("scan_id", params.id);

      fields = (fieldsData || []).map((f) => ({ key: f.key, value: f.value }));
    }

    const templates = await loadMergedTemplates();

    const assessment = evaluateAntiCounterfeit(
      fields,
      { barcode, batchNumber, geoLocation },
      templates
    );

    if (scan) {
      const { error: insertErr } = await admin.from("counterfeit_detection_logs").insert({
        scan_id: params.id,
        authenticity_score: assessment.authenticity_score,
        verdict: assessment.verdict,
        flags: assessment.flags,
        geo_location: geoLocation || null,
      });
      if (insertErr) {
        console.error("Failed to persist counterfeit detection log:", insertErr);
        return NextResponse.json(
          { error: `Failed to save anti-counterfeit log: ${insertErr.message}` },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({
      ok: true,
      assessment,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to evaluate anti-counterfeit" },
      { status: 500 }
    );
  }
}
