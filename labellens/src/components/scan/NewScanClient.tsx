"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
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
} from "lucide-react";
import type { Role } from "@/core/roles";
import { getPortalPathForRole, getRoleViewConfig } from "@/core/roleView";
import DemoRoleSwitcher from "@/components/ui/DemoRoleSwitcher";
import Navbar from "@/components/ui/Navbar";
import { safeSaveScan } from "@/lib/scanStorage";
import {
  transportFetch,
  OfflineFallbackError,
  isOffline,
} from "@/lib/network/inspectionTransport";
import { runOfflineOCR } from "@/lib/offline/tesseractOffline";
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
      const base64 = result.split(",")[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

interface NewScanClientProps {
  role: Role;
  userEmail?: string;
  isDemo?: boolean;
}

export default function NewScanClient({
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
  const [scanCity, setScanCity] = useState("Bengaluru");
  const [manualBarcode, setManualBarcode] = useState("");
  const [manualBatch, setManualBatch] = useState("");
  const [showAntiCounterfeitOptions, setShowAntiCounterfeitOptions] = useState(false);
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [scanStage, setScanStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  function handleFileSelect(key: string, file: File | undefined) {
    if (!file) return;
    setFiles((prev) => ({ ...prev, [key]: file }));
    const reader = new FileReader();
    reader.onload = (e) => {
      setPreviews((prev) => ({ ...prev, [key]: e.target?.result as string }));
    };
    reader.readAsDataURL(file);
  }

  function handleRemoveFile(key: string) {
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
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setScanStage("Preparing packaging images...");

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

      const scanId = `scan-${Date.now()}`;

      setScanStage("Encoding images for OCR inspection...");
      const imagePayloads: { panel: string; base64: string; mimeType: string }[] = [];
      for (const entry of filledEntries) {
        const base64 = await fileToBase64(entry.file);
        imagePayloads.push({
          panel: entry.panel,
          base64,
          mimeType: entry.file.type || "image/jpeg",
        });
      }

      const photoData: { panel: string; dataUrl: string }[] = [];
      for (const entry of filledEntries) {
        const key = entry.panel;
        if (previews[key]) {
          photoData.push({ panel: key, dataUrl: previews[key] });
        }
      }

      let extractionData: any = null;
      let usedOffline = false;

      try {
        setScanStage("Running Gemini Vision OCR extraction...");

        const directRes = await transportFetch("/api/extract-direct", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            images: imagePayloads,
            title: title.trim() || undefined,
            scanType,
            barcode: manualBarcode.trim() || undefined,
            batchNumber: manualBatch.trim() || undefined,
            geoLocation: scanCity.trim() ? { city: scanCity.trim() } : undefined,
          }),
          timeoutMs: 45_000,
        });

        extractionData = await directRes.json().catch(() => null);

        if (!directRes.ok || !extractionData?.ok) {
          let rawError = extractionData?.error || `Extraction failed with HTTP status ${directRes.status}`;
          try {
            if (typeof rawError === "string" && rawError.trim().startsWith("{")) {
              const parsed = JSON.parse(rawError);
              if (parsed?.error?.message) rawError = parsed.error.message;
            }
          } catch {}
          throw new Error(rawError);
        }
      } catch (onlineErr: any) {
        if (onlineErr instanceof OfflineFallbackError || isOffline() || onlineErr.message?.includes("fetch")) {
          usedOffline = true;
          setScanStage("Auto-Offline: Running local Tesseract OCR...");

          const ocrResult = await runOfflineOCR(photoData);

          setScanStage(
            role === "customer"
              ? "Auto-Offline: Preparing nutrition & pack summary..."
              : "Auto-Offline: Running Legal Metrology checks..."
          );
          const legalReport = runLegalMetrologyChecks(
            ocrResult.extraction.fields.map((f) => ({
              key: f.key,
              value: f.value,
              unit: f.unit,
              confidence: f.confidence,
              status: f.status,
            })),
            ocrResult.rawText
          );

          const antiCounterfeitAssessment = evaluateAntiCounterfeit(
            ocrResult.extraction.fields,
            {
              barcode: manualBarcode.trim() || undefined,
              batchNumber: manualBatch.trim() || undefined,
              geoLocation: scanCity.trim() ? { city: scanCity.trim() } : undefined,
            },
            DEFAULT_MASTER_TEMPLATES
          );

          extractionData = {
            ok: true,
            scan_id: scanId,
            detected_panels: ocrResult.extraction.detected_panels,
            product_summary: ocrResult.extraction.product_summary,
            fields: ocrResult.extraction.fields,
            fields_count: ocrResult.extraction.fields.length,
            offline: true,
            extraction_source: "offline_tesseract",
            ocr_confidence: ocrResult.avgConfidence,
            processing_time_ms: ocrResult.processingTimeMs,
            raw_ocr_text: ocrResult.rawText,
            legal_metrology_report: legalReport,
            anti_counterfeit: antiCounterfeitAssessment,
            review_flags: ocrResult.reviewFlags,
            message: ocrResult.extraction.fields.length === 0
              ? "No readable text detected by local OCR. Try re-capturing with better lighting."
              : `Offline extraction: ${ocrResult.extraction.fields.length} fields found (${Math.round(ocrResult.avgConfidence)}% avg confidence).`,
          };

          await saveOfflineInspection({
            id: scanId,
            title: title.trim() || ocrResult.extraction.product_summary?.product_name || "Offline Scan",
            scanType: scanType as "product" | "draft_label",
            status: "needs_review",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            extractionSource: "offline_tesseract",
            fields: ocrResult.extraction.fields.map((f) => ({
              key: f.key,
              value: f.value,
              unit: f.unit,
              confidence: f.confidence,
              status: f.status,
              panel_source: f.panel_source,
            })),
            rawOcrText: ocrResult.rawText,
            legalMetrologyReport: legalReport,
            antiCounterfeit: antiCounterfeitAssessment,
            photoKeys: photoData.map((p) => p.panel),
            synced: false,
            scanCity: scanCity.trim() || undefined,
            manualBarcode: manualBarcode.trim() || undefined,
            manualBatch: manualBatch.trim() || undefined,
          });
          await saveInspectionPhotos(scanId, photoData);
          await enqueueForSync(scanId);
        } else {
          throw onlineErr;
        }
      }

      setScanStage("Compiling pack dossier...");

      const finalScanId = extractionData?.scan_id || scanId;
      const resolvedTitle =
        title.trim() ||
        extractionData.product_summary?.product_name ||
        "New Package Scan";

      const scanData = {
        id: finalScanId,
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

      await new Promise((r) => setTimeout(r, 400));
      window.location.href = `/scan/${finalScanId}`;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      setScanStage(null);
    }
  }

  const selectedCount = Object.values(files).filter(Boolean).length;

  return (
    <div className="min-h-screen bg-slate-950/40 text-slate-100 flex flex-col relative font-tenor">
      <DemoRoleSwitcher currentRole={role} isDemo={isDemo} />
      <Navbar role={role} userEmail={userEmail} />

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 w-full flex-1 relative z-10">
        {viewConfig.showOfflineMetrologyPanel && (
          <div className="mb-4">
            <OfflineSyncBanner />
          </div>
        )}

        <div className="mb-6">
          <Link
            href={portalPath}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-eucalyptus hover:text-clay transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to {viewConfig.portalName}</span>
          </Link>
        </div>

        <div className="rounded-3xl border-2 border-eucalyptus/60 bg-ivory text-slate-900 shadow-2xl overflow-hidden ring-1 ring-clay/30">
          <div className="p-6 sm:p-8 bg-slate-950 text-ivory border-b-2 border-eucalyptus relative overflow-hidden">
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-clay via-peach to-eucalyptus" />

            <div className="flex items-center justify-between gap-3 mb-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-clay/20 text-peach border border-clay/40">
                <Sparkles className="w-3.5 h-3.5 text-clay" />
                <span>
                  {scanType === "draft_label"
                    ? "Pre-Print Pre-Press Audit • 1:1 Scale Proof"
                    : `${viewConfig.portalName} • ${viewConfig.portalSubtitle}`}
                </span>
              </span>
              <span className="text-[11px] text-eucalyptus uppercase tracking-wider font-semibold hidden sm:inline">
                {viewConfig.portalName}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-ivory">
              {scanType === "draft_label"
                ? "Pre-Print Artwork Audit & Proof Verification"
                : role === "customer"
                  ? "Scan Food Pack for Nutrition & Summary"
                  : "Capture Package for Compliance Verification"}
            </h1>
            <p className="text-xs sm:text-sm text-eucalyptus/90 mt-1.5 max-w-2xl leading-relaxed">
              {scanType === "draft_label"
                ? "Upload flat pre-press digital artwork, packaging mechanicals, or proofs for preliminary Legal Metrology & FSSAI checklist checks before production."
                : role === "customer"
                  ? "Snap clear photos of your food pack to get plain-language sugar & salt breakdowns, ingredient summaries, and international benchmarks."
                  : "Snap clear photos of package panels to extract statutory declarations and evaluate deterministic Legal Metrology rules."}
            </p>

            <div className="mt-6 flex flex-wrap gap-2.5 border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => setMode("quick")}
                className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all ${
                  mode === "quick"
                    ? "bg-clay text-slate-950 shadow-md shadow-clay/20 ring-2 ring-peach/60"
                    : "bg-slate-900/80 text-eucalyptus hover:bg-slate-800 hover:text-ivory border border-eucalyptus/30"
                }`}
              >
                <Scan className="w-4 h-4 text-slate-950" />
                <span>Quick Single Photo</span>
              </button>

              <button
                type="button"
                onClick={() => setMode("multi")}
                className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all ${
                  mode === "multi"
                    ? "bg-clay text-slate-950 shadow-md shadow-clay/20 ring-2 ring-peach/60"
                    : "bg-slate-900/80 text-eucalyptus hover:bg-slate-800 hover:text-ivory border border-eucalyptus/30"
                }`}
              >
                <Layers className="w-4 h-4 text-slate-950" />
                <span>Multi-Panel Breakdown (4 Panels)</span>
              </button>
            </div>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className={role === "customer" ? "sm:col-span-3" : "sm:col-span-2"}>
                <label className="block text-xs font-bold text-slate-800 mb-1.5 uppercase tracking-wider">
                  Product Name / Title (Optional)
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Lay's American Style Cream & Onion or Fabsta Digestive Biscuits"
                  maxLength={120}
                  className="w-full text-sm font-bold border-2 border-eucalyptus rounded-xl p-3 bg-white text-slate-950 placeholder:text-slate-400 focus:ring-2 focus:ring-clay focus:border-clay focus:outline-none transition-all shadow-sm"
                />
              </div>

              {role !== "customer" && (
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5 uppercase tracking-wider">
                    Scan Classification
                  </label>
                  <select
                    value={scanType}
                    onChange={(e) => setScanType(e.target.value as any)}
                    className="w-full text-sm font-bold border-2 border-eucalyptus rounded-xl p-3 bg-white text-slate-950 focus:ring-2 focus:ring-clay focus:border-clay focus:outline-none transition-all shadow-sm"
                  >
                    {role === "inspector" && <option value="product">Consumer Pack (Commercial)</option>}
                    <option value="draft_label">Pre-Print Draft (Manufacturer)</option>
                  </select>
                </div>
              )}
            </div>

            {scanType === "draft_label" && role !== "customer" && (
              <div className="rounded-xl border border-blue-300 bg-blue-50/80 p-3.5 text-xs text-blue-950 flex items-center justify-between gap-3 shadow-sm">
                <div className="flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-pulse shrink-0" />
                  <span>
                    <strong>1:1 Flat Artwork Scale Mode Active:</strong> Calibrated for pre-press mechanical proofs and flat mockups prior to production.
                  </span>
                </div>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2.5 py-1 rounded bg-blue-600 text-white shrink-0">
                  Pre-Print Audit
                </span>
              </div>
            )}

            {viewConfig.showAntiCounterfeit && (
              <div className="rounded-2xl border-2 border-eucalyptus bg-pistachio/45 p-4 space-y-3 transition-all shadow-sm">
                <button
                  type="button"
                  onClick={() => setShowAntiCounterfeitOptions(!showAntiCounterfeitOptions)}
                  className="w-full flex items-center justify-between text-left text-xs font-bold text-slate-900 hover:text-clay transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-clay" />
                    <span>Anti-Counterfeit & Geo-Routing Parameters (Inspector)</span>
                  </span>
                  <span className="text-slate-600 font-medium text-[11px] flex items-center gap-1">
                    {showAntiCounterfeitOptions ? "Hide" : "Configure City / Barcode / Batch"}
                    {showAntiCounterfeitOptions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                </button>

                {showAntiCounterfeitOptions && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-eucalyptus">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-800 mb-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-600" />
                        <span>Scan Location / City</span>
                      </label>
                      <input
                        type="text"
                        value={scanCity}
                        onChange={(e) => setScanCity(e.target.value)}
                        placeholder="e.g. Bengaluru, Mumbai, Delhi"
                        className="w-full text-xs font-bold border border-eucalyptus rounded-lg p-2.5 bg-white text-slate-950 focus:ring-1 focus:ring-clay focus:border-clay focus:outline-none placeholder:text-slate-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-800 mb-1">
                        Physical Barcode (EAN-13)
                      </label>
                      <input
                        type="text"
                        value={manualBarcode}
                        onChange={(e) => setManualBarcode(e.target.value)}
                        placeholder="e.g. 8901063142213"
                        className="w-full text-xs font-bold border border-eucalyptus rounded-lg p-2.5 bg-white text-slate-950 focus:ring-1 focus:ring-clay focus:border-clay focus:outline-none font-mono placeholder:text-slate-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-800 mb-1">
                        Inkjet Batch Number
                      </label>
                      <input
                        type="text"
                        value={manualBatch}
                        onChange={(e) => setManualBatch(e.target.value)}
                        placeholder="e.g. BRT202409A"
                        className="w-full text-xs font-bold border border-eucalyptus rounded-lg p-2.5 bg-white text-slate-950 focus:ring-1 focus:ring-clay focus:border-clay focus:outline-none font-mono placeholder:text-slate-400"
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
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-950 bg-clay px-3 py-1 rounded-full shrink-0 shadow-sm">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Image Attached
                    </span>
                  )}
                </div>

                {previews["full_pack"] ? (
                  <div className="relative aspect-[16/9] w-full rounded-2xl overflow-hidden bg-slate-950 border-2 border-eucalyptus shadow-inner max-h-[380px]">
                    <img src={previews["full_pack"]} alt="Pack photo" className="w-full h-full object-contain" />
                    <button
                      type="button"
                      onClick={() => handleRemoveFile("full_pack")}
                      className="absolute top-3 right-3 p-2 bg-slate-900/80 hover:bg-rose-600 text-white rounded-xl transition-colors shadow-lg"
                      title="Remove photo"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center p-8 sm:p-12 border-2 border-dashed border-eucalyptus hover:border-clay rounded-2xl cursor-pointer bg-white/90 hover:bg-pistachio/50 transition-all group shadow-sm">
                    <div className="w-14 h-14 rounded-2xl bg-pistachio border border-eucalyptus flex items-center justify-center text-slate-800 group-hover:text-clay group-hover:scale-105 transition-all mb-3 shadow-sm">
                      <Camera className="w-7 h-7" />
                    </div>
                    <span className="text-sm font-bold text-slate-900 group-hover:text-clay transition-colors">
                      Tap to Take Photo or Browse Pack Image
                    </span>
                    <span className="text-xs text-slate-500 mt-1 text-center max-w-sm">
                      Rear camera on mobile • JPG, PNG, WebP up to 8MB.
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => handleFileSelect("full_pack", e.target.files?.[0])}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            )}

            {mode === "multi" && (
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-2 uppercase tracking-wider">
                  Package Panels (Select at least 1 panel to proceed)
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {PANELS.map((p) => {
                    const hasFile = !!files[p.key];
                    const preview = previews[p.key];

                    return (
                      <div
                        key={p.key}
                        className={`p-5 rounded-2xl border-2 transition-all duration-200 ${
                          hasFile
                            ? "border-clay bg-pistachio/80 shadow-md ring-1 ring-clay/40"
                            : "border-eucalyptus bg-white hover:bg-pistachio/40 hover:border-clay/60 shadow-sm"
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
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-950 bg-clay px-2.5 py-0.5 rounded-full shrink-0 shadow-sm">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Ready
                            </span>
                          )}
                        </div>

                        <div className="mt-3.5">
                          {preview ? (
                            <div className="relative aspect-[16/9] w-full rounded-xl overflow-hidden bg-slate-950 border border-eucalyptus shadow-sm">
                              <img src={preview} alt={p.label} className="w-full h-full object-cover" />
                              <button
                                type="button"
                                onClick={() => handleRemoveFile(p.key)}
                                className="absolute top-2 right-2 p-1.5 bg-slate-900/80 hover:bg-rose-600 text-white rounded-lg transition-colors shadow"
                                title="Remove photo"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <label className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-eucalyptus hover:border-clay rounded-xl cursor-pointer bg-white/90 hover:bg-pistachio/60 transition-all group">
                              <div className="flex items-center gap-2 text-slate-700 group-hover:text-clay">
                                <Camera className="w-5 h-5" />
                                <span className="text-xs font-bold">Tap to Take Photo or Browse</span>
                              </div>
                              <span className="text-[10px] text-slate-500 mt-1">
                                Rear camera on phones • JPG, PNG, WebP up to 10MB
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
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
              <div className="p-4 rounded-xl bg-peach border-2 border-clay text-slate-900 text-xs flex items-center gap-2.5 shadow-sm">
                <AlertCircle className="w-4 h-4 shrink-0 text-clay" />
                <span className="font-semibold">{error}</span>
              </div>
            )}

            {busy && scanStage && (
              <div className="p-4 rounded-xl bg-pistachio border-2 border-eucalyptus text-slate-900 text-xs flex items-center gap-2.5 shadow-sm">
                <span className="w-4 h-4 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin shrink-0" />
                <span className="font-semibold">{scanStage}</span>
              </div>
            )}

            <div className="pt-5 border-t-2 border-eucalyptus/60 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-700 font-medium">
                {selectedCount === 0
                  ? "Attach at least 1 packaging photo to scan"
                  : `${selectedCount} panel photo${selectedCount > 1 ? "s" : ""} selected for extraction`}
              </span>

              <button
                type="button"
                disabled={busy || selectedCount === 0}
                onClick={submit}
                className="px-7 py-3 rounded-xl bg-clay hover:bg-[#c98f65] active:scale-[0.98] disabled:opacity-50 text-slate-950 font-bold text-sm shadow-lg shadow-clay/25 transition-all flex items-center gap-2.5 border border-clay/60 cursor-pointer"
              >
                {busy ? (
                  <>
                    <span className="w-4 h-4 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                    <span>{scanStage || "Processing..."}</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 text-slate-950" />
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

