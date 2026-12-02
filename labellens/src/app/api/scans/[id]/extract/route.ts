import { persistExtractedFields, missingUpgrade } from "@/lib/scanPersistence";
// POST /api/scans/:id/extract: multimodal extraction across all uploaded panels using Gemini Vision API.
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { supabaseUser, supabaseAdmin } from "@/lib/supabaseServer";
import { can } from "@/core/roles";
import { assertTransition, type ScanStatus } from "@/core/scanStatus";
import { extractWithGemini, GeminiConfigError, type ImageInput } from "@/core/geminiExtractor";
import {
  evaluateAntiCounterfeit,
  DEFAULT_MASTER_TEMPLATES,
  type MasterTemplate,
} from "@/core/antiCounterfeit";

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!can(session.role, "scan.extract")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const admin = supabaseAdmin();

  try {
    const sb = session.isDemo ? supabaseAdmin() : supabaseUser();

    // 1. Fetch scan record
    const { data: scan, error: scanErr } = await sb
      .from("scans")
      .select("id,title,owner_id,status")
      .eq("id", params.id)
      .single();

    if (scanErr || !scan) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    if (scan.owner_id !== session.userId && session.role !== "inspector") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    try {
      assertTransition(scan.status as ScanStatus, "processing");
    } catch {
      // Allow re-extraction if already processing or reviewed
    }

    const { data: claim, error: claimError } = await admin.from("scans").update({status:"processing",processing_started_at:new Date().toISOString()}).eq("id",params.id).eq("status",scan.status).or(`processing_started_at.is.null,processing_started_at.lt.${new Date(Date.now()-300000).toISOString()}`).select("id").maybeSingle();
    if (!missingUpgrade(claimError) && (claimError || !claim)) return NextResponse.json({error:"Extraction is already in progress. Refresh before retrying."},{status:409});
    const { error: procErr } = await admin
      .from("scans")
      .update({ status: "processing" })
      .eq("id", params.id);
    if (procErr) {
      console.error("Failed to transition scan to processing:", procErr);
    }

    // 2. Retrieve all image assets for this scan
    const { data: assets, error: assetsErr } = await admin
      .from("image_assets")
      .select("id,panel,storage_key")
      .eq("scan_id", params.id);

    if (assetsErr) {
      throw new Error(`Could not load scan image assets: ${assetsErr.message}`);
    }

    const imageInputs: ImageInput[] = [];

    if (assets && assets.length > 0) {
      for (const asset of assets) {
        const { data: fileData, error: dlError } = await admin.storage
          .from("scan-images")
          .download(asset.storage_key);

        if (dlError || !fileData) {
          console.warn(`Could not download image asset ${asset.id}:`, dlError?.message);
          continue;
        }
        const arrayBuffer = await fileData.arrayBuffer();
        imageInputs.push({
          panelHint: asset.panel,
          mimeType: fileData.type || "image/jpeg",
          buffer: Buffer.from(arrayBuffer),
          assetId: asset.id,
        });
      }
    }

    // 3. Multimodal extraction with Gemini Vision
    const extraction = await extractWithGemini(imageInputs, scan.title || undefined);
    const result = extraction.result;

    // 4. Batch upsert into extracted_fields table
    if (result.fields && result.fields.length > 0) {
      const rows = result.fields.map((f) => {
        const matchingAsset = assets?.find((a) => a.panel === f.panel_source) || assets?.[0];
        return {
          scan_id: params.id,
          key: f.key,
          value: f.value,
          unit: f.unit || null,
          confidence: f.confidence,
          status: f.status,
          source_asset_id: matchingAsset?.id || null,
          bounding_box: f.bounding_box ?? null,
        };
      });

      const { error: insErr } = await persistExtractedFields(admin,session.userId,params.id,rows,{provider:"online_gemini",model:extraction.model,latencyMs:extraction.latencyMs,detected_panels:result.detected_panels});
      if (insErr) {
        throw new Error(`Failed saving extracted fields: ${insErr.message}`);
      }
    }

    // 5. Evaluate anti-counterfeit & persist log
    let templates: MasterTemplate[] = DEFAULT_MASTER_TEMPLATES;
    try {
      const { data: dbTemplates } = await admin.from("product_master_templates").select("*");
      if (dbTemplates && dbTemplates.length > 0) {
        const dbMapped: MasterTemplate[] = dbTemplates.map((t) => ({
          id: t.id,
          brand_name: t.brand_name,
          product_name: t.product_name,
          official_barcode: t.official_barcode,
          expected_fssai_license: t.expected_fssai_license,
          allowed_batch_regex: t.allowed_batch_regex,
          authorized_states: t.authorized_states || [],
          authorized_cities: t.authorized_cities || [],
          golden_extracted_fields: t.golden_extracted_fields || {},
        }));
        templates = [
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
    } catch {}

    const antiCounterfeitAssessment = evaluateAntiCounterfeit(
      result.fields.map((f) => ({ key: f.key, value: f.value })),
      {},
      templates
    );

    const { error: acLogErr } = await admin.from("counterfeit_detection_logs").insert({
      scan_id: params.id,
      authenticity_score: antiCounterfeitAssessment.authenticity_score,
      verdict: antiCounterfeitAssessment.verdict,
      flags: antiCounterfeitAssessment.flags,
    });
    if (acLogErr) {
      console.warn("Counterfeit log insert warning:", acLogErr.message);
    }

    // 6. Update scan status to needs_review
    const { error: statusErr } = await admin
      .from("scans")
      .update({ status: "needs_review" })
      .eq("id", params.id);
    if (statusErr) {
      console.error("Failed updating scan status to needs_review:", statusErr);
    }

    return NextResponse.json({
      ok: true,
      detected_panels: result.detected_panels,
      fields_count: result.fields.length,
      anti_counterfeit: antiCounterfeitAssessment,
      message: extraction.message,
    });
  } catch (err: any) {
    console.error("Extraction route exception:", err);
    try {
      await admin.from("scans").update({ status: "failed" }).eq("id", params.id);
    } catch {}

    const statusCode = err instanceof GeminiConfigError ? err.statusCode : 500;
    return NextResponse.json(
      { error: err.message || "Extraction failed", fields: [] },
      { status: statusCode }
    );
  }
}
