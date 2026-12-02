"use client";

import { useState, useEffect, useRef } from "react";
import AccountScope from "@/components/ui/AccountScope";
import Link from "next/link";
import { STATES } from "@/core/customer/types";
import { requestId } from "@/components/customer/api";
import { saveCapture, listCaptures, deleteCapture, type CaptureDraft } from "@/lib/offlineCapture";
import {
  Camera,
  Upload,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Trash2,
  Layers,
  Scan,
  ShieldCheck,
  MapPin,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  WifiOff,
  Barcode,
  QrCode,
} from "lucide-react";
import type { Role } from "@/core/roles";
import { getPortalPathForRole, getRoleViewConfig } from "@/core/roleView";
import { canonicalizeFieldKey, composeProductTitle } from "@/core/fieldCanonical";
import { normalizePanelForDb } from "@/core/uploadValidation";
import DemoRoleSwitcher from "@/components/ui/DemoRoleSwitcher";
import Navbar from "@/components/ui/Navbar";
import { safeSaveScan } from "@/lib/scanStorage";
import {
  transportFetch,
  OfflineFallbackError,
} from "@/lib/network/inspectionTransport";
import {
  decodeBarcodesAndQRsFromFiles,
  type BarcodeQrDecodeSummary,
} from "@/lib/vision/barcodeQrDecoder";
import { runOfflineOCR, prewarmOfflineOcrWorker } from "@/lib/offline/tesseractOffline";
import { runLegalMetrologyChecks } from "@/core/rules/legalMetrologyOffline";
import { evaluateAntiCounterfeit, DEFAULT_MASTER_TEMPLATES } from "@/core/antiCounterfeit";
import {
  saveOfflineInspection,
  saveInspectionPhotos,
  enqueueForSync,
} from "@/lib/offline/offlineInspectionStore";
import OfflineSyncBanner from "@/components/ui/OfflineSyncBanner";

const PANELS = [
  {
    key: "front",
    label: "1. Front of Pack",
    desc: "Brand logo, product title, veg/non-veg logo & net quantity",
    icon: "🏷️",
  },
  {
    key: "ingredients",
    label: "2. Ingredient Declaration",
    desc: "Complete ingredient sequence, allergens & vegetable oil types",
    icon: "🌾",
  },
  {
    key: "nutrition",
    label: "3. Nutrition Facts Table",
    desc: "Per 100g / per serving table (energy, sugar, sodium, fats)",
    icon: "📊",
  },
  {
    key: "declaration",
    label: "4. Statutory Declarations",
    desc: "MRP, batch no, date of mfg / expiry & consumer care address",
    icon: "⚖️",
  },
] as const;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64 = result.split(",")[1] || "";
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function compressImageForUpload(
  file: File,
  maxEdge = 1600,
  quality = 0.85
): Promise<{ base64: string; mimeType: string; dataUrl: string }> {
  if (typeof document === "undefined") {
    const base64 = await fileToBase64(file);
    const mimeType = file.type || "image/jpeg";
    return { base64, mimeType, dataUrl: `data:${mimeType};base64,${base64}` };
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const origW = Math.max(1, img.naturalWidth || img.width);
        const origH = Math.max(1, img.naturalHeight || img.height);
        const longEdge = Math.max(origW, origH);
        const scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
        const targetW = Math.max(1, Math.round(origW * scale));
        const targetH = Math.max(1, Math.round(origH * scale));

        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("2D canvas unavailable");

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        const base64 = dataUrl.split(",")[1] || "";
        URL.revokeObjectURL(url);
        resolve({ base64, mimeType: "image/jpeg", dataUrl });
      } catch {
        URL.revokeObjectURL(url);
        fileToBase64(file).then((base64) => {
          const mimeType = file.type || "image/jpeg";
          resolve({ base64, mimeType, dataUrl: `data:${mimeType};base64,${base64}` });
        });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      fileToBase64(file).then((base64) => {
        const mimeType = file.type || "image/jpeg";
        resolve({ base64, mimeType, dataUrl: `data:${mimeType};base64,${base64}` });
      });
    };
    img.src = url;
  });
}

interface NewScanClientProps {
  userId: string;
  role: Role;
  userEmail?: string;
  isDemo?: boolean;
}

export default function NewScanClient({
  userId,
  role,
  userEmail,
  isDemo = false,
}: NewScanClientProps) {
  const portalPath = getPortalPathForRole(role);
  const viewConfig = getRoleViewConfig(role);

  const [mode, setMode] = useState<"quick" | "multi">("multi");
  const [title, setTitle] = useState("");
  const [scanType, setScanType] = useState<"product" | "draft_label">(
    role === "manufacturer" ? "draft_label" : "product"
  );
  const [scanState, setScanState] = useState("");
  const operation = useRef<string>("");
  const operationFingerprint=useRef("");
  function ensureOperation(){const next=JSON.stringify([title,scanType,scanCity,scanState,mode,manualBarcode,manualBatch,Object.entries(files).map(([panel,file])=>[panel,file?.name,file?.size,file?.lastModified])]);if(!operation.current||(operationFingerprint.current&&operationFingerprint.current!==next))operation.current=requestId();operationFingerprint.current=next;return operation.current;}
  const [savedDrafts,setSavedDrafts] = useState<CaptureDraft[]>([]);
  const [draftMessage,setDraftMessage] = useState("");
  useEffect(() => { void listCaptures(userId).then(setSavedDrafts).catch(() => {}); }, [userId]);
  const [scanCity, setScanCity] = useState("Bengaluru");
  const [manualBarcode, setManualBarcode] = useState("");
  const [manualBatch, setManualBatch] = useState("");
  const [showAntiCounterfeitOptions, setShowAntiCounterfeitOptions] = useState(false);
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [panelCodes, setPanelCodes] = useState<Record<string, { barcode: string | null; qrCount: number }>>({});
  const [busy, setBusy] = useState(false);
  const [scanStage, setScanStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allowManualOffline, setAllowManualOffline] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const type = params.get("type");
      if (role === "manufacturer" || type === "draft_label" || type === "draft" || type === "manufacturer") {
        if (role !== "customer") setScanType("draft_label");
      } else if (type === "product") {
        setScanType("product");
      }
    }
  }, [role]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const warmIfOffline = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        void prewarmOfflineOcrWorker();
      }
    };
    warmIfOffline();
    window.addEventListener("offline", warmIfOffline);
    return () => window.removeEventListener("offline", warmIfOffline);
  }, []);

  function handleFileSelect(key: string, file: File | undefined) {
    if (!file) return;
    if (!["image/jpeg","image/png","image/webp"].includes(file.type) || !file.size || file.size > 8*1024*1024) { setError("Choose a JPEG, PNG or WebP image up to 8 MB."); return; }
    operation.current="";
    setFiles((prev) => ({ ...prev, [key]: file }));
    setError(null);
    setAllowManualOffline(false);

    const reader = new FileReader();
    reader.onload = (e) => {
      setPreviews((prev) => ({ ...prev, [key]: e.target?.result as string }));
    };
    reader.readAsDataURL(file);

    // Non-blocking optical Barcode & QR pre-scan for instant upload badge feedback
    decodeBarcodesAndQRsFromFiles([{ panel: key, file }])
      .then((res) => {
        setPanelCodes((prev) => ({
          ...prev,
          [key]: { barcode: res.barcode, qrCount: res.qrCodes.length },
        }));
        if (res.barcode && !manualBarcode.trim()) {
          setManualBarcode(res.barcode);
        }
      })
      .catch(() => {});
  }

  function handleRemoveFile(key: string) {
    operation.current="";
    setFiles((prev) => {
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
    setPreviews((prev) => {
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
    setPanelCodes((prev) => {
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  }

  async function runOfflineInspectionFlow(params: {
    scanId: string;
    photoData: { panel: string; dataUrl: string }[];
    effectiveBarcode?: string;
    barcodePanel?: string | null;
    decodedSummary: BarcodeQrDecodeSummary;
    geoPayload?: { city?: string; state?: string };
  }) {
    const { scanId, photoData, effectiveBarcode, barcodePanel, decodedSummary, geoPayload } = params;
    setScanStage("Offline Mode: Initializing local AI OCR...");

    const ocrResult = await runOfflineOCR(photoData, {
      barcode: effectiveBarcode,
      onProgress: (p) => {
        setScanStage(`Offline Mode: ${p.message}`);
      },
    });
    const mergedFields = ocrResult.extraction.fields.map((f) => ({
      ...f,
      key: canonicalizeFieldKey(f.key),
    }));

    const upsertOfflineField = (
      key: string,
      value: string | undefined,
      panelSource: "front" | "ingredients" | "nutrition" | "declaration",
      override = false
    ) => {
      const cleanVal = value?.trim();
      if (!cleanVal) return;
      const idx = mergedFields.findIndex((f) => canonicalizeFieldKey(f.key) === key);
      if (idx >= 0) {
        if (override) {
          mergedFields[idx] = {
            ...mergedFields[idx],
            value: cleanVal,
            confidence: 0.99,
            status: "ok",
            panel_source: panelSource,
          };
        }
        return;
      }
      mergedFields.push({
        key,
        value: cleanVal,
        unit: null,
        confidence: 0.99,
        status: "ok",
        panel_source: panelSource,
      });
    };

    const resolvedBarcodePanel = barcodePanel ? normalizePanelForDb(barcodePanel) : "declaration";
    upsertOfflineField("barcode", effectiveBarcode, resolvedBarcodePanel, true);
    upsertOfflineField("batch_number", manualBatch.trim() || undefined, "declaration", false);
    if (decodedSummary.qrCodes.length > 0) {
      const qrJoined = decodedSummary.qrCodes.map((q) => q.data).join(" | ");
      const qrPanel = normalizePanelForDb(decodedSummary.qrCodes[0].panel);
      upsertOfflineField("qr_code_data", qrJoined, qrPanel, true);
    }

    setScanStage(
      role === "customer"
        ? "Offline Mode: Preparing nutrition & pack summary..."
        : "Offline Mode: Verifying Legal Metrology & Anti-Counterfeit rules..."
    );

    const legalReport = runLegalMetrologyChecks(
      mergedFields.map((f) => ({
        key: f.key,
        value: f.value,
        unit: f.unit,
        confidence: f.confidence,
        status: f.status,
      })),
      ocrResult.rawText
    );

    const antiCounterfeitAssessment = evaluateAntiCounterfeit(
      mergedFields,
      {
        barcode: effectiveBarcode || undefined,
        batchNumber: manualBatch.trim() || undefined,
        geoLocation: geoPayload,
      },
      DEFAULT_MASTER_TEMPLATES
    );

    const resolvedOfflineTitle = composeProductTitle(
      ocrResult.extraction.product_summary?.brand,
      ocrResult.extraction.product_summary?.product_name,
      title
    );

    const extractionData = {
      ok: true,
      scan_id: scanId,
      detected_panels: ocrResult.extraction.detected_panels,
      product_summary: ocrResult.extraction.product_summary,
      fields: mergedFields,
      fields_count: mergedFields.length,
      offline: true,
      extraction_source: "offline_tesseract",
      ocr_confidence: ocrResult.avgConfidence,
      processing_time_ms: ocrResult.processingTimeMs,
      raw_ocr_text: ocrResult.rawText,
      legal_metrology_report: legalReport,
      anti_counterfeit: antiCounterfeitAssessment,
      review_flags: ocrResult.reviewFlags,
      message:
        mergedFields.length === 0
          ? "No readable text detected by local OCR. Try re-capturing with better lighting."
          : `Offline extraction: ${mergedFields.length} fields found (${Math.round(
              ocrResult.avgConfidence
            )}% avg confidence).`,
    };

    await saveOfflineInspection({
      id: scanId,
      ownerId: userId,
      requestId: operation.current,
      title: resolvedOfflineTitle,
      scanType: scanType as "product" | "draft_label",
      status: "needs_review",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      extractionSource: "offline_tesseract",
      fields: mergedFields.map((f) => ({
        key: f.key,
        value: f.value,
        unit: f.unit,
        confidence: f.confidence,
        status: f.status,
        panel_source: f.panel_source,
        bounding_box: f.bounding_box,
      })),
      rawOcrText: ocrResult.rawText,
      legalMetrologyReport: legalReport,
      antiCounterfeit: antiCounterfeitAssessment,
      photoKeys: photoData.map((p) => p.panel),
      synced: false,
      scanCity: scanCity.trim() || undefined,
      geoLocation: geoPayload,
      manualBarcode: effectiveBarcode || undefined,
      manualBatch: manualBatch.trim() || undefined,
    });
    await saveInspectionPhotos(scanId, photoData);
    await enqueueForSync(scanId);

    return extractionData;
  }

  async function finalizeAndNavigate(
    scanId: string,
    extractionData: any,
    usedOffline: boolean,
    photoData: { panel: string; dataUrl: string }[]
  ) {
    setScanStage("Compiling pack dossier...");

    const finalScanId = extractionData?.scan_id || scanId;
    const resolvedTitle = composeProductTitle(
      extractionData.product_summary?.brand,
      extractionData.product_summary?.product_name,
      title
    );

    const scanData = {
      id: finalScanId,
      ownerId: userId,
      title: resolvedTitle,
      scanType,
      status: "needs_review",
      createdAt: new Date().toISOString(),
      anti_counterfeit: extractionData.anti_counterfeit || null,
      offline: usedOffline,
      extraction_source: usedOffline ? "offline_tesseract" : "online_gemini",
      raw_ocr_text: extractionData.raw_ocr_text || null,
      legal_metrology_report: extractionData.legal_metrology_report || null,
      extraction: {
        detected_panels: extractionData.detected_panels || [],
        product_summary: extractionData.product_summary || null,
        fields: extractionData.fields || [],
        anti_counterfeit: extractionData.anti_counterfeit || null,
      },
      photos: photoData,
    };

    await safeSaveScan(finalScanId, scanData, photoData);
    if (extractionData.persistence_warnings?.length) {
      await saveOfflineInspection({id:finalScanId,ownerId:userId,requestId:operation.current,title:resolvedTitle,scanType,status:"needs_review",createdAt:scanData.createdAt,updatedAt:new Date().toISOString(),extractionSource:"online_gemini",fields:(extractionData.fields??[]).map((f:any)=>({...f,panel_source:f.panel_source??"front"})),synced:false,geoLocation:{city:scanCity,state:scanState}});
      await saveInspectionPhotos(finalScanId,photoData);await enqueueForSync(finalScanId);
    } else if (operation.current) await deleteCapture(operation.current).catch(() => {});

    await new Promise((r) => setTimeout(r, 250));
    window.location.href = `/scan/${finalScanId}`;
  }

  async function submit(forceOffline = false) {
    setBusy(true);
    setError(null);
    setAllowManualOffline(false);
    setScanStage("Decoding Barcode & QR...");

    try {
      const activeKeys = mode === "quick" ? ["full_pack"] : PANELS.map((p) => p.key);
      const filledEntries: { panel: string; file: File }[] = [];
      for (const key of activeKeys) {
        const f = files[key];
        if (f) filledEntries.push({ panel: key, file: f });
      }

      if (filledEntries.length === 0) {
        throw new Error("Please attach at least 1 packaging photo to start scanning.");
      }

      ensureOperation();
      const scanId = `scan-${operation.current}`;
      const geoPayload = { ...(scanCity.trim() ? {city:scanCity.trim()} : {}), ...(scanState ? {state:scanState} : {}) };
      await saveCapture({key:operation.current,userId,state:scanState,title,files:files as CaptureDraft["files"],uploaded:[],updatedAt:new Date().toISOString()}).catch(() => {});

      // Phase 3: Optical Barcode & QR decoding on original full-resolution photos BEFORE compression
      const decodedSummary = await decodeBarcodesAndQRsFromFiles(filledEntries).catch(() => ({
        barcode: null,
        barcodeFormat: null,
        barcodePanel: null,
        qrCodes: [],
      }));
      const effectiveBarcode = manualBarcode.trim() || decodedSummary.barcode || undefined;

      // Phase 1: Client-side canvas downscaling (1600px max edge, JPEG 0.85) to keep payload <1.2MB
      setScanStage("Optimizing Photos...");
      const imagePayloads: { panel: string; base64: string; mimeType: string }[] = [];
      const photoData: { panel: string; dataUrl: string }[] = [];
      for (const entry of filledEntries) {
        const compressed = await compressImageForUpload(entry.file, 1600, 0.85);
        imagePayloads.push({
          panel: entry.panel,
          base64: compressed.base64,
          mimeType: compressed.mimeType,
        });
        photoData.push({
          panel: entry.panel,
          dataUrl: compressed.dataUrl,
        });
      }

      if (forceOffline) {
        const extractionData = await runOfflineInspectionFlow({
          scanId,
          photoData,
          effectiveBarcode,
          barcodePanel: decodedSummary.barcodePanel,
          decodedSummary,
          geoPayload,
        });
        await finalizeAndNavigate(scanId, extractionData, true, photoData);
        return;
      }

      let extractionData: any = null;
      let usedOffline = false;

      try {
        setScanStage("Analyzing with Gemini Vision AI...");

        const directRes = await transportFetch("/api/extract-direct", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            images: imagePayloads,
            requestId: operation.current,
            title: title.trim() || undefined,
            scanType,
            barcode: effectiveBarcode,
            barcodePanel: decodedSummary.barcodePanel || undefined,
            qrCodes: decodedSummary.qrCodes.length > 0 ? decodedSummary.qrCodes : undefined,
            batchNumber: manualBatch.trim() || undefined,
            geoLocation: geoPayload,
          }),
          timeoutMs: 90_000,
        });

        setScanStage("Verifying Rules...");
        extractionData = await directRes.json().catch(() => null);

        if (!directRes.ok || !extractionData?.ok) {
          let rawError =
            extractionData?.error || `Extraction failed with HTTP status ${directRes.status}`;
          try {
            if (typeof rawError === "string" && rawError.trim().startsWith("{")) {
              const parsed = JSON.parse(rawError);
              if (parsed?.error?.message) rawError = parsed.error.message;
            }
          } catch {}
          throw new Error(rawError);
        }
      } catch (onlineErr: any) {
        const deviceIsOffline = typeof navigator !== "undefined" && !navigator.onLine;
        const genuineDisconnect =
          onlineErr instanceof OfflineFallbackError && onlineErr.reason === "network_offline";

        if (deviceIsOffline || genuineDisconnect) {
          usedOffline = true;
          extractionData = await runOfflineInspectionFlow({
            scanId,
            photoData,
            effectiveBarcode,
            barcodePanel: decodedSummary.barcodePanel,
            decodedSummary,
            geoPayload,
          });
        } else {
          setAllowManualOffline(true);
          throw onlineErr;
        }
      }

      await finalizeAndNavigate(scanId, extractionData, usedOffline, photoData);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setScanStage(null);
    }
  }

  const selectedCount = Object.values(files).filter(Boolean).length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <AccountScope userId={userId} />
      <DemoRoleSwitcher currentRole={role} isDemo={isDemo} />
      <Navbar role={role} userEmail={userEmail} />

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 w-full flex-1 space-y-5">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <label className="block text-sm font-semibold">Purchase / scan state<select className="mt-2 w-full rounded-xl border border-slate-300 p-2" value={scanState} disabled={busy} onChange={e=>{setScanState(e.target.value);operation.current="";}}><option value="">Select state for batch destination checks</option>{STATES.map(state=><option key={state}>{state}</option>)}</select></label>
          <button type="button" disabled={busy||!Object.keys(files).length} className="rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={async()=>{try{ensureOperation();await saveCapture({key:operation.current,userId,state:scanState,title,files:files as CaptureDraft["files"],uploaded:[],updatedAt:new Date().toISOString()});setSavedDrafts(await listCaptures(userId));setDraftMessage("Photos saved on this device. Resume here at any time.");}catch{setError("Device storage is unavailable. Keep this page open and retry.");}}}>Save photo draft</button>
          {draftMessage&&<p role="status" className="text-sm text-emerald-700">{draftMessage}</p>}
          {!!savedDrafts.length&&<details><summary className="cursor-pointer text-sm font-semibold">Saved photo drafts ({savedDrafts.length})</summary><ul>{savedDrafts.map(d=><li key={d.key} className="flex flex-wrap items-center gap-3 border-t py-3 text-sm"><span className="flex-1">{d.title||"Untitled capture"} / {d.state||"State not set"}</span><button disabled={busy} className="rounded-lg border px-3 py-1" onClick={()=>{setFiles(d.files);setTitle(d.title);setScanState(d.state);operation.current=d.key;setMode(d.files.full_pack?"quick":"multi");Object.entries(d.files).forEach(([panel,file])=>{if(file){const reader=new FileReader();reader.onload=()=>setPreviews(prev=>({...prev,[panel]:String(reader.result)}));reader.readAsDataURL(file);}});setDraftMessage("Draft restored. Start extraction to continue.");}}>Resume</button><button disabled={busy} className="rounded-lg border px-3 py-1" onClick={async()=>{await deleteCapture(d.key);setSavedDrafts(await listCaptures(userId));}}>Delete local draft</button></li>)}</ul></details>}
        </section>

        <OfflineSyncBanner userId={userId} />

        <div>
          <Link
            href={portalPath}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-700 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to {viewConfig.portalName}</span>
          </Link>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white shadow-sm hover:shadow-md transition-all duration-200 overflow-hidden">
          {/* Light Mode Header */}
          <div className="p-6 sm:p-8 bg-slate-50/80 border-b border-slate-200 relative">
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 via-sky-500 to-amber-500" />

            <div className="flex items-center justify-between gap-3 mb-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {scanType === "draft_label"
                    ? "Pre-Print Pre-Press Audit • 1:1 Scale Proof"
                    : `${viewConfig.portalName} • ${viewConfig.portalSubtitle}`}
                </span>
              </span>
              <span className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold hidden sm:inline">
                {viewConfig.portalName}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              {scanType === "draft_label"
                ? "Pre-Print Artwork Audit & Proof Verification"
                : role === "customer"
                  ? "Scan Food Pack for Nutrition & Summary"
                  : "Capture Package for Compliance Verification"}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-1.5 max-w-2xl leading-relaxed">
              {scanType === "draft_label"
                ? "Upload flat pre-press digital artwork, packaging mechanicals, or proofs for preliminary Legal Metrology & FSSAI checklist checks before production."
                : role === "customer"
                  ? "Snap clear photos of your food pack to get plain-language sugar & salt breakdowns, ingredient summaries, and international benchmarks."
                  : "Snap clear photos of package panels to extract statutory declarations and evaluate deterministic Legal Metrology rules."}
            </p>

            {/* Mode Toggle Buttons (uses currentColor on icons) */}
            <div className="mt-6 flex flex-wrap gap-2.5 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setMode("quick")}
                className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all duration-200 ${
                  mode === "quick"
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
                }`}
              >
                <Scan className="w-4 h-4" />
                <span>Quick Single Photo</span>
              </button>

              <button
                type="button"
                onClick={() => setMode("multi")}
                className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all duration-200 ${
                  mode === "multi"
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
                }`}
              >
                <Layers className="w-4 h-4" />
                <span>Multi-Panel Breakdown (4 Panels)</span>
              </button>
            </div>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={role === "customer" ? "sm:col-span-3" : "sm:col-span-2"}>
                <label
                  htmlFor="scan-title"
                  className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider"
                >
                  Product Name / Title (Optional)
                </label>
                <input
                  id="scan-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Lay's American Style Cream & Onion or Digestive Biscuits"
                  maxLength={120}
                  className="w-full text-sm font-medium border border-slate-300 rounded-xl p-3 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 focus:bg-white focus:outline-none transition-all"
                />
              </div>

              {role !== "customer" && (
                <div>
                  <label
                    htmlFor="scan-type"
                    className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider"
                  >
                    Scan Classification
                  </label>
                  <select
                    id="scan-type"
                    value={scanType}
                    onChange={(e) => setScanType(e.target.value as any)}
                    className="w-full text-sm font-medium border border-slate-300 rounded-xl p-3 bg-slate-50 text-slate-900 focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 focus:bg-white focus:outline-none transition-all"
                  >
                    {role === "inspector" && <option value="product">Consumer Pack (Commercial)</option>}
                    <option value="draft_label">Pre-Print Draft (Manufacturer)</option>
                  </select>
                </div>
              )}
            </div>

            {scanType === "draft_label" && role !== "customer" && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-600 animate-pulse shrink-0" />
                  <span>
                    <strong>1:1 Flat Artwork Scale Mode Active:</strong> Calibrated for pre-press mechanical proofs and flat mockups prior to production.
                  </span>
                </div>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2.5 py-1 rounded-full bg-sky-600 text-white shrink-0">
                  Pre-Print Audit
                </span>
              </div>
            )}

            {viewConfig.showAntiCounterfeit && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 transition-all">
                <button
                  type="button"
                  onClick={() => setShowAntiCounterfeitOptions(!showAntiCounterfeitOptions)}
                  className="w-full flex items-center justify-between text-left text-xs font-bold text-slate-800 hover:text-emerald-700 transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>Anti-Counterfeit & Geo-Routing Parameters (Inspector)</span>
                  </span>
                  <span className="text-slate-500 font-medium text-[11px] flex items-center gap-1">
                    {showAntiCounterfeitOptions ? "Hide" : "Configure City / Barcode / Batch"}
                    {showAntiCounterfeitOptions ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </span>
                </button>

                {showAntiCounterfeitOptions && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200">
                    <div>
                      <label htmlFor="scan-city" className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-500" />
                        <span>Scan Location / City</span>
                      </label>
                      <input
                        id="scan-city"
                        type="text"
                        value={scanCity}
                        onChange={(e) => setScanCity(e.target.value)}
                        placeholder="e.g. Bengaluru, Mumbai, Delhi"
                        className="w-full text-xs font-medium border border-slate-300 rounded-lg p-2.5 bg-white text-slate-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none placeholder:text-slate-400"
                      />
                    </div>
                    <div>
                      <label htmlFor="manual-barcode" className="block text-[11px] font-bold text-slate-700 mb-1">
                        Physical Barcode (EAN-13)
                      </label>
                      <input
                        id="manual-barcode"
                        type="text"
                        value={manualBarcode}
                        onChange={(e) => setManualBarcode(e.target.value)}
                        placeholder="e.g. 8901491101813"
                        className="w-full text-xs font-mono font-medium border border-slate-300 rounded-lg p-2.5 bg-white text-slate-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none placeholder:text-slate-400"
                      />
                    </div>
                    <div>
                      <label htmlFor="manual-batch" className="block text-[11px] font-bold text-slate-700 mb-1">
                        Inkjet Batch Number
                      </label>
                      <input
                        id="manual-batch"
                        type="text"
                        value={manualBatch}
                        onChange={(e) => setManualBatch(e.target.value)}
                        placeholder="e.g. 2.9/N3 270926◊"
                        className="w-full text-xs font-mono font-medium border border-slate-300 rounded-lg p-2.5 bg-white text-slate-900 focus:ring-2 focus:ring-emerald-600 focus:outline-none placeholder:text-slate-400"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {mode === "quick" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Take or Upload Full Pack Photo</h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Automatically reads visible label fields from a single photo (online or auto-offline).
                    </p>
                  </div>
                  {files["full_pack"] && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {panelCodes["full_pack"]?.barcode && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                          <Barcode className="w-3 h-3" />
                          {panelCodes["full_pack"].barcode}
                        </span>
                      )}
                      {(panelCodes["full_pack"]?.qrCount ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-800 bg-sky-50 border border-sky-200 px-2.5 py-0.5 rounded-full">
                          <QrCode className="w-3 h-3" />
                          QR detected
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Image Attached
                      </span>
                    </div>
                  )}
                </div>

                {previews["full_pack"] ? (
                  <div className="relative aspect-[16/9] w-full rounded-2xl overflow-hidden bg-slate-100 border border-slate-200 max-h-[380px]">
                    <img src={previews["full_pack"]} alt="Pack photo" className="w-full h-full object-contain" />
                    <button
                      type="button"
                      onClick={() => handleRemoveFile("full_pack")}
                      className="absolute top-3 right-3 p-2 bg-white/95 hover:bg-rose-600 text-slate-700 hover:text-white border border-slate-200 rounded-xl transition-colors shadow-sm"
                      title="Remove photo"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center p-8 sm:p-12 border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl cursor-pointer bg-slate-50/70 hover:bg-emerald-50/40 transition-all group">
                    <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 group-hover:scale-105 transition-transform mb-3">
                      <Camera className="w-7 h-7" />
                    </div>
                    <span className="text-sm font-bold text-slate-900 group-hover:text-emerald-700 transition-colors">
                      Tap to Take Photo or Browse Pack Image
                    </span>
                    <span className="text-xs text-slate-500 mt-1 text-center max-w-sm">
                      Rear camera on mobile • JPG, PNG, WebP up to 8MB.
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      aria-label="Full pack photo"
                      onChange={(e) => handleFileSelect("full_pack", e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            )}

            {mode === "multi" && (
              <div>
                <p className="block text-xs font-bold text-slate-700 mb-2.5 uppercase tracking-wider">
                  Package Panels (Select at least 1 panel to proceed)
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {PANELS.map((p) => {
                    const hasFile = !!files[p.key];
                    const preview = previews[p.key];
                    const inputId = `panel-file-${p.key}`;

                    return (
                      <div
                        key={p.key}
                        className={`p-5 rounded-2xl border transition-all duration-200 ${
                          hasFile
                            ? "border-emerald-300 bg-emerald-50/40 shadow-sm"
                            : "border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="text-2xl">{p.icon}</span>
                            <div>
                              <h3 className="text-sm font-bold text-slate-900">{p.label}</h3>
                              <p className="text-[11px] text-slate-600 leading-tight mt-0.5">{p.desc}</p>
                            </div>
                          </div>

                          {hasFile && (
                            <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
                              {panelCodes[p.key]?.barcode && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                  <Barcode className="w-3 h-3" />
                                  {panelCodes[p.key].barcode}
                                </span>
                              )}
                              {(panelCodes[p.key]?.qrCount ?? 0) > 0 && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-sky-800 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full">
                                  <QrCode className="w-3 h-3" />
                                  QR
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Ready
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="mt-3.5">
                          {preview ? (
                            <div className="relative aspect-[16/9] w-full rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                              <img src={preview} alt={p.label} className="w-full h-full object-cover" />
                              <button
                                type="button"
                                onClick={() => handleRemoveFile(p.key)}
                                className="absolute top-2 right-2 p-1.5 bg-white/95 hover:bg-rose-600 text-slate-700 hover:text-white border border-slate-200 rounded-lg transition-colors shadow-sm"
                                title="Remove photo"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <label
                              htmlFor={inputId}
                              className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-xl cursor-pointer bg-slate-50/70 hover:bg-emerald-50/40 transition-all group"
                            >
                              <div className="flex items-center gap-2 text-slate-700 group-hover:text-emerald-700">
                                <Camera className="w-5 h-5" />
                                <span className="text-xs font-bold">Tap to Take Photo or Browse</span>
                              </div>
                              <span className="text-[10px] text-slate-500 mt-1">
                                Rear camera on phones • JPG, PNG, WebP up to 8MB
                              </span>
                              <input
                                id={inputId}
                                type="file"
                                accept="image/*"
                                capture="environment"
                                aria-label={p.label}
                                onChange={(e) => handleFileSelect(p.key, e.target.files?.[0])}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
                  <div className="space-y-1">
                    <span className="font-bold block">Online Gemini Vision Extraction Failed</span>
                    <span className="font-medium text-rose-800 block break-words">{error}</span>
                  </div>
                </div>
                {allowManualOffline && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => submit(false)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry Gemini Vision</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => submit(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 font-bold text-xs shadow-sm transition-colors"
                    >
                      <WifiOff className="w-3.5 h-3.5 text-amber-700" />
                      <span>Use Offline Tesseract OCR Instead</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {busy && scanStage && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2.5">
                <span className="w-4 h-4 border-2 border-emerald-600/30 border-t-emerald-600 rounded-full animate-spin shrink-0" />
                <span className="font-semibold">{scanStage}</span>
              </div>
            )}

            <div className="pt-5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-600 font-medium">
                {selectedCount === 0
                  ? "Attach at least 1 packaging photo to scan"
                  : `${selectedCount} panel photo${selectedCount > 1 ? "s" : ""} selected for extraction`}
              </span>

              <button
                type="button"
                disabled={busy || selectedCount === 0}
                onClick={() => submit(false)}
                className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white font-bold text-sm shadow-sm hover:shadow transition-all flex items-center gap-2.5 cursor-pointer"
              >
                {busy ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>{scanStage || "Processing..."}</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    <span>Upload & Start Extraction ({selectedCount})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
