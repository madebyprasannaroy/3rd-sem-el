import { createPersistedScan, persistExtractedFields, saveImageAsset } from "@/lib/scanPersistence";
import { z } from "zod";
// POST /api/extract-direct: Validates & optimizes images via sharp, runs Gemini Vision OCR, evaluates anti-counterfeit checks, and persists to Supabase.
import { NextResponse } from "next/server";
import sharp from "sharp";
import { extractWithGemini, GeminiConfigError, type ImageInput } from "@/core/geminiExtractor";
import { getSession } from "@/lib/auth";
import { supabaseAdmin, getOrCreateDefaultUserId } from "@/lib/supabaseServer";
import { evaluateAntiCounterfeit, type MasterTemplate, DEFAULT_MASTER_TEMPLATES } from "@/core/antiCounterfeit";
import { validateUpload, normalizePanelForDb, MAX_UPLOAD_BYTES } from "@/core/uploadValidation";
import { canonicalizeFieldKey, composeProductTitle } from "@/core/fieldCanonical";

interface IncomingImage {
  panel?: string;
  base64: string;
  mimeType?: string;
}

function stripDataUrlPrefix(raw: string): { base64: string; detectedMime?: string } {
  const match = raw.match(/^data:([^;]+);base64,([\s\S]*)$/i);
  if (match) {
    return { detectedMime: match[1].toLowerCase(), base64: match[2].trim() };
  }
  return { base64: raw.trim() };
}

async function loadMergedTemplates(): Promise<MasterTemplate[]> {
  try {
    const admin = supabaseAdmin();
    const { data: dbTemplates, error } = await admin.from("product_master_templates").select("*");
    if (error) {
      console.warn("Could not load product_master_templates:", error.message);
      return DEFAULT_MASTER_TEMPLATES;
    }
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
  } catch (err: any) {
    console.warn("Template merge error:", err?.message || err);
  }
  return DEFAULT_MASTER_TEMPLATES;
}

async function optimizeIncomingImages(
  images: IncomingImage[]
): Promise<{ inputs: ImageInput[]; dims: Map<number, { width?: number; height?: number }> }> {
  const inputs: ImageInput[] = [];
  const dims = new Map<number, { width?: number; height?: number }>();

  for (let idx = 0; idx < images.length; idx++) {
    const img = images[idx];
    if (!img || typeof img.base64 !== "string" || !img.base64.trim()) {
      throw new GeminiConfigError(`Image #${idx + 1} is empty or missing base64 data.`, 422);
    }

    const { base64, detectedMime } = stripDataUrlPrefix(img.base64);
    const panel = img.panel || "full_pack";
    const mime = (detectedMime || img.mimeType || "image/jpeg").toLowerCase();
    const rawBuffer = Buffer.from(base64, "base64");

    if (rawBuffer.length > MAX_UPLOAD_BYTES) {
      throw new GeminiConfigError(`Image #${idx + 1} exceeds maximum 8 MB upload limit.`, 422);
    }

    const validation = validateUpload({
      mime,
      size: rawBuffer.length,
      panel,
      head: rawBuffer.subarray(0, 12),
    });

    if (!validation.ok) {
      throw new GeminiConfigError(`Invalid image #${idx + 1}: ${validation.reason}`, 422);
    }

    try {
      const optimized = await sharp(rawBuffer)
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer({ resolveWithObject: true });

      dims.set(idx, { width: optimized.info.width, height: optimized.info.height });
      inputs.push({
        panelHint: panel,
        mimeType: "image/jpeg",
        buffer: optimized.data,
        assetId: `direct-asset-${idx}`,
      });
    } catch {
      throw new GeminiConfigError(`Image #${idx + 1} could not be decoded as a valid image.`, 422);
    }
  }

  return { inputs, dims };
}

async function persistScanAssetsAndFields(params: {
  ownerId: string;
  scanId: string;
  imageInputs: ImageInput[];
  dims: Map<number, { width?: number; height?: number }>;
  fields: {
    key: string;
    value: string | null;
    unit?: string | null;
    confidence?: number;
    status?: string;
    panel_source?: string;
    bounding_box?: [number,number,number,number];
  }[];
  antiCounterfeitAssessment?: {
    authenticity_score: number;
    verdict: string;
    flags: any[];
  } | null;
  metadata?: Record<string, unknown>;
  geoLocation?: { city?: string; state?: string; lat?: number; lng?: number } | null;
}): Promise<string[]> {
  const admin = supabaseAdmin();
  const warnings: string[] = [];
  const assetMap = new Map<string, string>();

  for (const [idx, img] of params.imageInputs.entries()) {
    const dbPanel = normalizePanelForDb(img.panelHint);
    const storageKey = `${params.ownerId}/${params.scanId}/panel-${idx}.jpg`;

    const { error: uploadErr } = await admin.storage
      .from("scan-images")
      .upload(storageKey, img.buffer, { contentType: "image/jpeg", upsert: true });

    if (uploadErr) {
      console.error("Supabase storage upload error:", uploadErr);
      warnings.push(`Storage upload failed for panel ${dbPanel}: ${uploadErr.message}`);
      continue;
    }

    const dim = params.dims.get(idx);
    const {data:assetRow,error:assetErr}=await saveImageAsset(admin,{scan_id:params.scanId,owner_id:params.ownerId,panel:dbPanel,storage_key:storageKey,width:dim?.width??null,height:dim?.height??null});

    if (assetErr) {
      console.error("Supabase image_assets insert error:", assetErr);
      warnings.push(`Failed to save image asset (${dbPanel}): ${assetErr.message}`);
      continue;
    }

    if (assetRow?.id) {
      assetMap.set(dbPanel, assetRow.id);
      if (img.panelHint) {
        assetMap.set(img.panelHint, assetRow.id);
      }
    }
  }

  const fallbackAssetId = assetMap.values().next().value || null;

  if (params.fields.length > 0) {
    const fieldRows = params.fields.map((f) => ({
      scan_id: params.scanId,
      key: f.key,
      value: f.value,
      unit: f.unit || null,
      confidence: typeof f.confidence === "number" ? f.confidence : 0.9,
      status:
        f.status === "ok" || f.status === "uncertain" || f.status === "missing"
          ? f.status
          : "ok",
      source_asset_id:
        (f.panel_source ? assetMap.get(f.panel_source) : undefined) || fallbackAssetId,
      bounding_box: f.bounding_box ?? null,
    }));

    const { error: fieldsErr } = await persistExtractedFields(admin, params.ownerId, params.scanId, fieldRows, params.metadata);
    if (fieldsErr) {
      console.error("Supabase extracted_fields insert error:", fieldsErr);
      warnings.push(`Failed to persist extracted fields: ${fieldsErr.message}`);
    }
  }

  if (params.antiCounterfeitAssessment) {
    const { error: logErr } = await admin.from("counterfeit_detection_logs").insert({
      scan_id: params.scanId,
      authenticity_score: params.antiCounterfeitAssessment.authenticity_score,
      verdict: params.antiCounterfeitAssessment.verdict,
      flags: params.antiCounterfeitAssessment.flags,
      geo_location: params.geoLocation || null,
    });
    if (logErr) {
      console.error("Supabase counterfeit_detection_logs insert error:", logErr);
      warnings.push(`Failed to persist counterfeit log: ${logErr.message}`);
    }
  }

  return warnings;
}

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Not signed in", fields: [] }, { status: 401 });
    }

    const body = await req.json();
    const {
      images,
      title,
      scanType,
      barcode,
      barcodePanel,
      qrCodes,
      batchNumber,
      geoLocation,
      offlineSync,
      offlineRecord,
      requestId,
    } = body as {
      requestId?: string;
      images?: IncomingImage[];
      title?: string;
      scanType?: string;
      barcode?: string;
      barcodePanel?: string;
      qrCodes?: { data: string; panel?: string; isUrl?: boolean; domain?: string }[];
      batchNumber?: string;
      geoLocation?: { city?: string; state?: string; lat?: number; lng?: number };
      offlineSync?: boolean;
      offlineRecord?: {
        id: string;
        fields: {
          key: string;
          value: string | null;
          unit?: string | null;
          confidence: number;
          status: string;
          panel_source?: string;
          correctedValue?: string;
        }[];
        extractionSource?: string;
        rawOcrText?: string;
        legalMetrologyReport?: any;
        antiCounterfeit?: any;
        geoLocation?: { city?: string; state?: string; lat?: number; lng?: number };
        createdAt?: string;
        notes?: string;
      };
    };

    const admin = supabaseAdmin();
    const ownerId =
      session.userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session.userId)
        ? session.userId
        : await getOrCreateDefaultUserId();

    // Handle synced offline inspection records (captured locally via Tesseract.js when offline)
    if (offlineSync && offlineRecord) {
      if (!ownerId) {
        return NextResponse.json(
          { error: "Unable to resolve a valid Supabase user UUID for offline sync." },
          { status: 500 }
        );
      }

      const { data: scanRow, error: scanInsertErr } = await createPersistedScan(admin,{ownerId,title:title?.trim()||"Offline Package Scan",scanType,requestId:z.string().uuid().safeParse(requestId).success?requestId:undefined,offlineId:offlineRecord.id,state:offlineRecord.geoLocation?.state||geoLocation?.state,city:offlineRecord.geoLocation?.city||geoLocation?.city});

      if (scanInsertErr || !scanRow?.id) {
        console.error("Offline sync scan insert error:", scanInsertErr);
        return NextResponse.json(
          { error: scanInsertErr?.message || "Failed to create scan record during offline sync." },
          { status: 500 }
        );
      }

      let imageInputs: ImageInput[] = [];
      let dims = new Map<number, { width?: number; height?: number }>();
      if (Array.isArray(images) && images.length > 0) {
        const optimized = await optimizeIncomingImages(images);
        imageInputs = optimized.inputs;
        dims = optimized.dims;
      }

      const syncedFields = Array.isArray(offlineRecord.fields)
        ? offlineRecord.fields.map((f) => ({
            key: f.key,
            value: f.correctedValue ?? f.value,
            unit: f.unit || null,
            confidence: f.confidence,
            status: f.status,
            panel_source: f.panel_source,
          }))
        : [];

      const effectiveGeo = offlineRecord.geoLocation || geoLocation || null;
      const templates = await loadMergedTemplates();
      const antiCounterfeitAssessment =
        evaluateAntiCounterfeit(
          syncedFields.map((f) => ({ key: f.key, value: f.value })),
          { barcode, batchNumber, geoLocation: effectiveGeo || undefined },
          templates
        );

      const persistenceWarnings = await persistScanAssetsAndFields({
        ownerId,
        scanId: scanRow.id,
        imageInputs,
        dims,
        fields: syncedFields,
        antiCounterfeitAssessment,
        geoLocation: effectiveGeo,
        metadata: {rawOcrText:offlineRecord.rawOcrText,provider:offlineRecord.extractionSource||"offline_tesseract",offlineId:offlineRecord.id},
      });

      for(const field of offlineRecord.fields.filter(f=>typeof f.correctedValue === "string")){
        const lookup=await admin.from("extracted_fields").select("id").eq("scan_id",scanRow.id).eq("key",canonicalizeFieldKey(field.key)).order("updated_at",{ascending:false}).limit(1).maybeSingle();
        if(lookup.data){const correction=await admin.rpc("ll_correct_field",{p_actor:ownerId,p_scan:scanRow.id,p_field:lookup.data.id,p_value:field.correctedValue});if(correction.error)persistenceWarnings.push("A pending correction could not be committed. Retry synchronization.");}
      }

      const { error: auditErr } = await admin.from("audit_events").insert({
        actor_id: ownerId,
        action: "scan.offline_synced",
        target_type: "scan",
        target_id: scanRow.id,
        detail: {
          offline_id: offlineRecord.id,
          extraction_source: offlineRecord.extractionSource || "offline_tesseract",
          has_raw_ocr: Boolean(offlineRecord.rawOcrText),
          has_metrology_report: Boolean(offlineRecord.legalMetrologyReport),
          notes: offlineRecord.notes || null,
        },
      });
      if (auditErr) {
        console.warn("Audit event insert warning during offline sync:", auditErr.message);
      }

      return NextResponse.json({
        ok: true,
        synced: true,
        scan_id: scanRow.id,
        persistence_warnings: persistenceWarnings.length > 0 ? persistenceWarnings : undefined,
      });
    }

    if (!images || !Array.isArray(images) || images.length === 0) {
      return NextResponse.json(
        { error: "No packaging images were provided for extraction.", fields: [] },
        { status: 400 }
      );
    }

    const { inputs: imageInputs, dims } = await optimizeIncomingImages(images);
    const extraction = await extractWithGemini(imageInputs, title || undefined);

    const mergedFields = extraction.fields.map((f) => ({
      ...f,
      key: canonicalizeFieldKey(f.key),
    }));

    const upsertDirectField = (
      key: string,
      value: string | undefined,
      panelSource: "front" | "ingredients" | "nutrition" | "declaration" | "unknown",
      preferOverride = false
    ) => {
      const cleanVal = value?.trim();
      if (!cleanVal) return;
      const canonKey = canonicalizeFieldKey(key);
      const existingIdx = mergedFields.findIndex((f) => canonicalizeFieldKey(f.key) === canonKey);
      if (existingIdx >= 0) {
        if (preferOverride) {
          mergedFields[existingIdx] = {
            ...mergedFields[existingIdx],
            value: cleanVal,
            confidence: 0.99,
            status: "ok",
            panel_source: panelSource,
          };
        }
        return;
      }
      mergedFields.push({
        key: canonKey,
        value: cleanVal,
        unit: null,
        confidence: 0.99,
        status: "ok",
        panel_source: panelSource,
      });
    };

    const normalizedBarcodePanel = barcodePanel ? normalizePanelForDb(barcodePanel) : "declaration";
    upsertDirectField("barcode", barcode, normalizedBarcodePanel, true);
    upsertDirectField("batch_number", batchNumber, "declaration", false);

    if (Array.isArray(qrCodes) && qrCodes.length > 0 && qrCodes[0]?.data) {
      const qrJoined = qrCodes.map((q) => q.data).filter(Boolean).join(" | ");
      const qrPanel = qrCodes[0].panel ? normalizePanelForDb(qrCodes[0].panel) : "declaration";
      upsertDirectField("qr_code_data", qrJoined, qrPanel, true);
    }

    const templates = await loadMergedTemplates();

    const antiCounterfeitAssessment = evaluateAntiCounterfeit(
      mergedFields,
      { barcode, batchNumber, geoLocation },
      templates
    );

    if (!ownerId) {
      return NextResponse.json(
        {
          error:
            "Unable to resolve Supabase user UUID for scan persistence. Verify Supabase configuration.",
          fields: mergedFields,
        },
        { status: 500 }
      );
    }

    const resolvedTitle = composeProductTitle(
      extraction.product_summary?.brand,
      extraction.product_summary?.product_name,
      title
    );

    const { data: scanRow, error: scanInsertErr } = await createPersistedScan(admin,{ownerId,title:resolvedTitle,scanType,requestId:z.string().uuid().safeParse(requestId).success?requestId:undefined,state:geoLocation?.state,city:geoLocation?.city});

    if (scanInsertErr || !scanRow?.id) {
      console.error("Supabase scan insert error:", scanInsertErr);
      return NextResponse.json(
        {
          error: `Database persistence failed creating scan: ${scanInsertErr?.message || "Unknown error"}`,
          fields: mergedFields,
        },
        { status: 500 }
      );
    }

    const persistenceWarnings = await persistScanAssetsAndFields({
      ownerId,
      scanId: scanRow.id,
      imageInputs,
      dims,
      fields: mergedFields,
      antiCounterfeitAssessment,
      geoLocation: geoLocation || null,
      metadata: {provider:"online_gemini",model:extraction.model,latencyMs:extraction.latencyMs,detected_panels:extraction.detected_panels},
    });

    return NextResponse.json({
      ok: true,
      scan_id: scanRow.id,
      detected_panels: extraction.detected_panels,
      product_summary: extraction.product_summary,
      fields: mergedFields,
      fields_count: mergedFields.length,
      anti_counterfeit: antiCounterfeitAssessment,
      message: extraction.message,
      persistence_warnings: persistenceWarnings.length > 0 ? persistenceWarnings : undefined,
    });
  } catch (err: any) {
    console.error("Direct extraction error:", err);
    if (err instanceof GeminiConfigError) {
      return NextResponse.json(
        { error: err.message, fields: [] },
        { status: err.statusCode }
      );
    }
    const msg = String(err?.message || "Extraction failed");
    const isAuthOrConfig =
      /API_KEY_INVALID|API key not valid|authentication failed|GEMINI_API_KEY/i.test(msg);
    return NextResponse.json(
      { error: msg, fields: [] },
      { status: isAuthOrConfig ? 422 : 500 }
    );
  }
}
