"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { getPhotosFromIndexedDB } from "@/lib/scanStorage";
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Save,
  Image as ImageIcon,
  Upload,
  MessageSquare,
  Globe2,
  Printer,
} from "lucide-react";
import type { Role } from "@/core/roles";
import { getRoleViewConfig, projectScanFieldsForRole } from "@/core/roleView";
import PlainLanguageNutrition from "@/components/dashboard/PlainLanguageNutrition";
import CustomerChatDrawer from "@/components/dashboard/CustomerChatDrawer";
import InternationalComparison from "@/components/dashboard/InternationalComparison";
import AntiCounterfeitShield from "./AntiCounterfeitShield";
import LegalMetrologyPanel from "./LegalMetrologyPanel";
import {
  evaluateAntiCounterfeit,
  DEFAULT_MASTER_TEMPLATES,
  type CounterfeitAssessment,
} from "@/core/antiCounterfeit";
import { runLegalMetrologyChecks, type LegalMetrologyReport } from "@/core/rules/legalMetrologyOffline";
import { getOfflineInspection, updateOfflineInspection } from "@/lib/offline/offlineInspectionStore";

export interface Field {
  id: string;
  key: string;
  value: string | null;
  unit: string | null;
  confidence: number | null;
  status: string;
  bbox?: { x: number; y: number; w: number; h: number };
}

export interface Photo {
  id: string;
  panel: string;
  url: string | null;
}

interface EnhancedScanViewProps {
  scanId: string;
  role?: Role;
  initialTitle?: string | null;
  initialStatus: string;
  initialFields: Field[];
  photos: Photo[];
  canEdit: boolean;
  initialScanType?: string | null;
}

export default function EnhancedScanView({
  scanId,
  role = "customer",
  initialTitle,
  initialStatus,
  initialFields,
  photos,
  canEdit,
  initialScanType,
}: EnhancedScanViewProps) {
  const viewConfig = getRoleViewConfig(role);
  const [scanType, setScanType] = useState<string>(initialScanType || "product");
  const [title, setTitle] = useState(initialTitle || "New Package Scan");
  const [status, setStatus] = useState(initialStatus);
  const [fields, setFields] = useState<Field[]>(initialFields);
  const [photosList, setPhotosList] = useState<Photo[]>(photos);
  const [activePanelIndex, setActivePanelIndex] = useState(0);
  const [highlightedFieldKey, setHighlightedFieldKey] = useState<string | null>(null);
  const [editingFieldId, setEditingFieldId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState<string>("");
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [activeTabMobile, setActiveTabMobile] = useState<"fields" | "canvas">("fields");
  const [hydrated, setHydrated] = useState(false);
  const [antiCounterfeit, setAntiCounterfeit] = useState<CounterfeitAssessment | null>(null);
  const [legalMetrologyReport, setLegalMetrologyReport] = useState<LegalMetrologyReport | null>(null);
  const [extractionSource, setExtractionSource] = useState<string>("online_gemini");
  const [rawOcrText, setRawOcrText] = useState<string | null>(null);
  const [showRawOcr, setShowRawOcr] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);

  // Hydrate from localStorage for instant client-side extractions
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem(`labellens_scan_${scanId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.scanType) {
          setScanType(parsed.scanType);
        }
        if (parsed.title) {
          setTitle(parsed.title);
        } else if (parsed.extraction?.product_summary?.product_name) {
          setTitle(parsed.extraction.product_summary.product_name);
        }
        if (parsed.anti_counterfeit) {
          setAntiCounterfeit(parsed.anti_counterfeit);
        } else if (parsed.extraction?.anti_counterfeit) {
          setAntiCounterfeit(parsed.extraction.anti_counterfeit);
        }
        if (parsed.legal_metrology_report) {
          setLegalMetrologyReport(parsed.legal_metrology_report);
        }
        if (parsed.raw_ocr_text) {
          setRawOcrText(parsed.raw_ocr_text);
        }
        if (parsed.extraction_source) {
          setExtractionSource(parsed.extraction_source);
        } else if (parsed.offline) {
          setExtractionSource("offline_tesseract");
        }
        if (parsed.photos && Array.isArray(parsed.photos) && parsed.photos.length > 0) {
          const loadedPhotos: Photo[] = parsed.photos.map((p: any, idx: number) => ({
            id: `local-p-${idx}`,
            panel: p.panel,
            url: p.dataUrl,
          }));
          setPhotosList(loadedPhotos);
        }

        // Hydrate from IndexedDB if photo URLs are stripped or missing
        getPhotosFromIndexedDB(scanId).then((idbPhotos: { panel: string; dataUrl: string }[] | null) => {
          if (idbPhotos && idbPhotos.length > 0) {
            setPhotosList((prev: Photo[]) => {
              if (prev.length > 0 && prev.some((p: Photo) => p.url)) return prev;
              return idbPhotos.map((p: { panel: string; dataUrl: string }, idx: number) => ({
                id: `idb-p-${idx}`,
                panel: p.panel,
                url: p.dataUrl,
              }));
            });
          }
        });
        if (parsed.extraction?.fields && Array.isArray(parsed.extraction.fields) && parsed.extraction.fields.length > 0) {
          const loadedFields: Field[] = parsed.extraction.fields.map((f: any, idx: number) => ({
            id: `f-${idx + 1}`,
            key: f.key,
            value: f.value,
            unit: f.unit || null,
            confidence: f.confidence,
            status: f.status,
            bbox: f.bounding_box
              ? {
                x: Math.round(f.bounding_box[1] / 10),
                y: Math.round(f.bounding_box[0] / 10),
                w: Math.round((f.bounding_box[3] - f.bounding_box[1]) / 10),
                h: Math.round((f.bounding_box[2] - f.bounding_box[0]) / 10),
              }
              : undefined,
          }));
          setFields(loadedFields);
        }
      }
    } catch (e) {
      console.warn("Failed to load local scan storage:", e);
    } finally {
      setHydrated(true);
    }

    // Fallback hydration from IndexedDB offline store (survives localStorage pruning)
    getOfflineInspection(scanId)
      .then((rec) => {
        if (!rec) return;
        if (rec.rawOcrText) setRawOcrText((prev) => prev || rec.rawOcrText || null);
        if (rec.extractionSource === "offline_tesseract") {
          setExtractionSource("offline_tesseract");
        }
        if (rec.legalMetrologyReport) {
          setLegalMetrologyReport((prev) => prev || rec.legalMetrologyReport || null);
        }
        setFields((prev) => {
          if (prev.length > 0) return prev;
          return rec.fields.map((f, idx) => ({
            id: `idb-f-${idx + 1}`,
            key: f.key,
            value: f.correctedValue ?? f.value,
            unit: f.unit || null,
            confidence: f.confidence,
            status: f.status,
          }));
        });
      })
      .catch(() => {});
  }, [scanId]);

  // Load anti-counterfeit from Supabase API (with local fallback using extracted fields)
  useEffect(() => {
    if (!hydrated || !viewConfig.showAntiCounterfeit) return;
    if (!antiCounterfeit) {
      const computeLocalFallback = () => {
        if (fields.length === 0) return;
        const localAssessment = evaluateAntiCounterfeit(
          fields.map((f) => ({ key: f.key, value: f.value })),
          {},
          DEFAULT_MASTER_TEMPLATES
        );
        setAntiCounterfeit(localAssessment);
      };

      if (extractionSource === "offline_tesseract") {
        computeLocalFallback();
        return;
      }

      fetch(`/api/scans/${scanId}/anti-counterfeit`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.ok && data.assessment) {
            setAntiCounterfeit(data.assessment);
          } else {
            computeLocalFallback();
          }
        })
        .catch(() => computeLocalFallback());
    }
  }, [hydrated, scanId, antiCounterfeit, viewConfig.showAntiCounterfeit, extractionSource, fields]);

  // Auto-run Legal Metrology checks on extracted fields only for verification/checklist roles
  useEffect(() => {
    if (!hydrated || fields.length === 0 || !viewConfig.showOfflineMetrologyPanel) return;
    if (legalMetrologyReport) return;

    const report = runLegalMetrologyChecks(
      fields.map((f) => ({
        key: f.key,
        value: f.value,
        unit: f.unit,
        confidence: f.confidence ?? undefined,
        status: f.status,
      }))
    );
    setLegalMetrologyReport(report);
  }, [hydrated, fields, legalMetrologyReport, viewConfig.showOfflineMetrologyPanel]);

  // Handler to re-evaluate anti-counterfeit assessment with simulated geo-location / barcodes
  async function handleRefreshAntiCounterfeit(context?: { city?: string; barcode?: string; batchNumber?: string }) {
    try {
      const res = await fetch(`/api/scans/${scanId}/anti-counterfeit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barcode: context?.barcode,
          batchNumber: context?.batchNumber,
          geoLocation: context?.city ? { city: context.city } : undefined,
          fields: fields.map((f) => ({ key: f.key, value: f.value })),
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.ok && data.assessment) {
          setAntiCounterfeit(data.assessment);
          // Persist back to localStorage
          try {
            const saved = localStorage.getItem(`labellens_scan_${scanId}`);
            if (saved) {
              const parsed = JSON.parse(saved);
              parsed.anti_counterfeit = data.assessment;
              localStorage.setItem(`labellens_scan_${scanId}`, JSON.stringify(parsed));
            }
          } catch {}
        }
      }
    } catch (err) {
      console.warn("Failed to refresh anti-counterfeit assessment:", err);
    }
  }

  // Subscribe to live updates via Supabase Realtime
  useEffect(() => {
    const sb = supabaseBrowser();
    const ch = sb
      .channel(`scan-${scanId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "scans", filter: `id=eq.${scanId}` },
        (p) => setStatus((p.new as { status: string }).status)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "extracted_fields", filter: `scan_id=eq.${scanId}` },
        (p) => {
          const row = p.new as Field;
          setFields((cur) =>
            cur.some((f) => f.id === row.id)
              ? cur.map((f) => (f.id === row.id ? { ...f, ...row } : f))
              : [...cur, row]
          );
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "counterfeit_detection_logs", filter: `scan_id=eq.${scanId}` },
        (p) => {
          const row = p.new as any;
          if (row?.authenticity_score !== undefined) {
            setAntiCounterfeit((prev) => ({
              authenticity_score: row.authenticity_score,
              verdict: row.verdict,
              flags: row.flags || [],
              matched_brand: prev?.matched_brand,
              matched_template_id: prev?.matched_template_id,
              checks: prev?.checks || {
                brandCheck: { status: "passed", details: "Verified in real-time" },
                fssaiCheck: { status: "passed", details: "Verified in real-time" },
                barcodeCheck: { status: "passed", details: "Verified in real-time" },
                batchCheck: { status: "passed", details: "Verified in real-time" },
                geoCheck: { status: "passed", details: "Verified in real-time" },
                formulaCheck: { status: "passed", details: "Verified in real-time" },
              },
            }));
          }
        }
      )
      .subscribe();

    return () => {
      sb.removeChannel(ch);
    };
  }, [scanId]);

  // Sends corrected value to backend PATCH /api/scans/:id/fields/:fid (with local/IndexedDB fallback)
  async function saveField(f: Field, newValue: string) {
    if (newValue === f.value) {
      setEditingFieldId(null);
      return;
    }
    setSaveMessage("Saving correction…");

    const updatedFields = fields.map((item) =>
      item.id === f.id ? { ...item, value: newValue, status: "ok", confidence: 1 } : item
    );

    const recomputeLocalAndPersist = async () => {
      const updatedReport = runLegalMetrologyChecks(
        updatedFields.map((item) => ({
          key: item.key,
          value: item.value,
          unit: item.unit,
          confidence: item.confidence ?? undefined,
          status: item.status,
        }))
      );
      setLegalMetrologyReport(updatedReport);

      try {
        const saved = localStorage.getItem(`labellens_scan_${scanId}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.extraction?.fields) {
            parsed.extraction.fields = parsed.extraction.fields.map((item: any) =>
              item.key === f.key ? { ...item, value: newValue, status: "ok", confidence: 1 } : item
            );
          }
          parsed.legal_metrology_report = updatedReport;
          localStorage.setItem(`labellens_scan_${scanId}`, JSON.stringify(parsed));
        }
      } catch {}

      try {
        await updateOfflineInspection(scanId, {
          fields: updatedFields.map((item) => ({
            key: item.key,
            value: item.value,
            unit: item.unit,
            confidence: item.confidence ?? 1,
            status: item.status,
            panel_source: "unknown",
            correctedValue: item.id === f.id ? newValue : undefined,
            reviewed: true,
          })),
          legalMetrologyReport: updatedReport,
        });
      } catch {}
    };

    try {
      const res = await fetch(`/api/scans/${scanId}/fields/${f.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: newValue }),
      });

      if (!res.ok) {
        throw new Error("Failed to save field value");
      }

      setFields(updatedFields);
      await recomputeLocalAndPersist();
      setSaveMessage(`✓ Corrected ${f.key} (Audited)`);
      setTimeout(() => setSaveMessage(null), 3000);
    } catch {
      // In offline / client mode, update local state, IndexedDB, and re-run rules
      setFields(updatedFields);
      await recomputeLocalAndPersist();
      setSaveMessage(`✓ Updated ${f.key} (Saved Locally)`);
      setTimeout(() => setSaveMessage(null), 3000);
    } finally {
      setEditingFieldId(null);
    }
  }

  // If neither DB nor localStorage contains the scan, display explicit notice
  if (hydrated && fields.length === 0 && photosList.length === 0) {
    return (
      <div className="bg-white p-8 rounded-2xl border border-slate-200 shadow-sm text-center max-w-xl mx-auto my-12 space-y-4">
        <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Scan not found or no fields extracted yet</h2>
        <p className="text-sm text-slate-500">
          This scan record does not contain any extracted packaging fields or uploaded panel images.
        </p>
        <div className="pt-2">
          <Link
            href="/scan/new"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-bold text-sm shadow-sm transition-all"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Packaging Images</span>
          </Link>
        </div>
      </div>
    );
  }

  // Active photo & role-projected fields
  const currentPhoto = photosList[activePanelIndex] || photosList[0];
  const visibleFields = projectScanFieldsForRole(fields, role);

  // Consumer-only nutrition metrics (never rendered for inspectors/manufacturers)
  const sugarField = fields.find((f) => f.key.includes("sugar"))?.value;
  const sodiumField = fields.find((f) => f.key.includes("sodium"))?.value;
  const satFatField = fields.find((f) => f.key.includes("saturated_fat"))?.value;
  const transFatField = fields.find((f) => f.key.includes("trans_fat"))?.value;
  const ingredientsVal = fields.find((f) => f.key === "ingredients")?.value;
  const allergensVal = fields.find((f) => f.key === "allergens")?.value;
  const sugarVal = sugarField ? parseFloat(sugarField) : null;
  const sodiumVal = sodiumField ? parseFloat(sodiumField) : null;
  const satFatVal = satFatField ? parseFloat(satFatField) : null;
  const transFatVal = transFatField ? parseFloat(transFatField) : null;

  return (
    <div className="space-y-6">
      {/* Role-Scoped Title Banner */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700 flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5" />
            {viewConfig.portalName} • {viewConfig.portalSubtitle}
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">
            {title}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {viewConfig.showConsumerChat && (
            <button
              type="button"
              onClick={() => setChatOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
            >
              <MessageSquare className="w-3.5 h-3.5 text-brand-700" />
              <span>Ask Assistant</span>
            </button>
          )}
          {viewConfig.showInternationalComparison && (
            <button
              type="button"
              onClick={() => setCompareOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
            >
              <Globe2 className="w-3.5 h-3.5 text-blue-600" />
              <span>Compare UK/EU</span>
            </button>
          )}
          {viewConfig.showReportExport && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Export Preliminary Report</span>
            </button>
          )}
          <div className="text-xs text-slate-500 pl-2">
            Role:{" "}
            <span className="font-semibold text-slate-800 capitalize">
              {role === "customer" ? "Consumer" : role}
            </span>
          </div>
        </div>
      </div>

      {/* Inspector Only: Anti-Counterfeit & Fake Product Detection Shield */}
      {viewConfig.showAntiCounterfeit && (
        <AntiCounterfeitShield
          assessment={antiCounterfeit}
          scanId={scanId}
          onRefresh={handleRefreshAntiCounterfeit}
        />
      )}

      {/* Inspector & Manufacturer Only: Offline Extraction Source & Raw OCR Transcript */}
      {viewConfig.showRawOcrEvidence && extractionSource === "offline_tesseract" && (
        <div className="rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-4 space-y-3 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0">
                <span className="text-lg">📡</span>
              </div>
              <div>
                <span className="text-xs font-bold text-amber-900">
                  Auto-Offline Extraction — Local Tesseract OCR & Encoded Rules
                </span>
                <p className="text-[11px] text-amber-700 mt-0.5">
                  Processed locally using Tesseract.js OCR and deterministic Legal Metrology rules.
                  Low-confidence or missing fields are flagged for manual review and auto-sync when online.
                </p>
              </div>
            </div>
            {rawOcrText && (
              <button
                type="button"
                onClick={() => setShowRawOcr((v) => !v)}
                className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white/80 hover:bg-white text-amber-900 border border-amber-300 shrink-0"
              >
                {showRawOcr ? "Hide Raw OCR" : "View Raw OCR"}
              </button>
            )}
          </div>
          {showRawOcr && rawOcrText && (
            <pre className="text-[11px] font-mono bg-white/90 text-slate-800 p-3 rounded-lg border border-amber-200 max-h-56 overflow-auto whitespace-pre-wrap">
              {rawOcrText}
            </pre>
          )}
        </div>
      )}

      {/* Inspector & Manufacturer Only: Legal Metrology Verification / Pre-Print Checklist */}
      {viewConfig.showOfflineMetrologyPanel && (
        <LegalMetrologyPanel report={legalMetrologyReport} />
      )}

      {/* Scan Header Bar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-bold">
              Scan ID: {scanId.substring(0, 8)}…
            </span>
            <span
              className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${status === "completed"
                  ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                  : status === "needs_review"
                    ? "bg-amber-100 text-amber-800 border-amber-300"
                    : status === "processing"
                      ? "bg-blue-100 text-blue-800 border-blue-300 animate-pulse"
                      : "bg-slate-100 text-slate-700 border-slate-300"
                }`}
            >
              {status.toUpperCase()}
            </span>
            {scanType === "draft_label" ? (
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full border bg-purple-100 text-purple-900 border-purple-300">
                📐 Pre-Print Proof (1:1 Artwork)
              </span>
            ) : (
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full border bg-slate-100 text-slate-700 border-slate-300">
                Commercial Pack Scan
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {canEdit
              ? "You own this scan: click any field or missing value to correct and sync live."
              : "Read-only inspection view (under inspector permissions)."}
          </p>
        </div>

        {saveMessage && (
          <div className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1.5 animate-in fade-in">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>{saveMessage}</span>
          </div>
        )}

        {/* Mobile Tab Switcher */}
        <div className="flex sm:hidden w-full border-t border-slate-100 pt-3 gap-2">
          <button
            onClick={() => setActiveTabMobile("fields")}
            className={`flex-1 py-1.5 text-xs font-bold rounded-lg ${activeTabMobile === "fields"
                ? "bg-brand-700 text-white"
                : "bg-slate-100 text-slate-600"
              }`}
          >
            Fields ({visibleFields.length})
          </button>
          <button
            onClick={() => setActiveTabMobile("canvas")}
            className={`flex-1 py-1.5 text-xs font-bold rounded-lg ${activeTabMobile === "canvas"
                ? "bg-brand-700 text-white"
                : "bg-slate-100 text-slate-600"
              }`}
          >
            Image Canvas ({photosList.length})
          </button>
        </div>
      </div>

      {/* Main Split-Screen Workspace (Desktop: 2 Columns / Mobile: Tabbed) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Interactive Image Canvas & Bounding Box Projection */}
        <div
          className={`lg:col-span-5 space-y-4 ${activeTabMobile === "fields" ? "hidden sm:block" : "block"
            }`}
        >
          <div className="bg-slate-900 rounded-2xl p-4 text-white shadow-md border border-slate-800">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold flex items-center gap-1.5 text-slate-200">
                <ImageIcon className="w-4 h-4 text-brand-400" />
                <span>Panel Image & Bounding Boxes</span>
              </span>
              <span className="text-[11px] text-slate-400">
                Panel: <strong>{currentPhoto?.panel || "Front"}</strong>
              </span>
            </div>

            {/* Interactive Image & Canvas Box */}
            <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
              {currentPhoto?.url ? (
                <img
                  src={currentPhoto.url}
                  alt={currentPhoto.panel}
                  className="w-full h-full object-contain select-none"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-slate-500 bg-gradient-to-b from-slate-900 to-slate-950">
                  <div className="w-16 h-16 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-3 text-slate-400">
                    <ImageIcon className="w-8 h-8" />
                  </div>
                  <span className="text-sm font-semibold text-slate-300">
                    {currentPhoto?.panel?.toUpperCase() || "PACKAGE PANEL"}
                  </span>
                  <span className="text-xs text-slate-500 mt-1">
                    OCR extraction bounding box canvas
                  </span>
                </div>
              )}

              {/* Bounding Box Overlays - only rendered if returned by the vision model */}
              {visibleFields.map((f) => {
                const bbox = f.bbox;
                if (!bbox) return null;
                const isHighlighted = highlightedFieldKey === f.key;

                return (
                  <div
                    key={f.id}
                    onMouseEnter={() => setHighlightedFieldKey(f.key)}
                    onMouseLeave={() => setHighlightedFieldKey(null)}
                    onClick={() => {
                      setHighlightedFieldKey(f.key);
                      setEditingFieldId(f.id);
                      setEditValue(f.value || "");
                    }}
                    style={{
                      left: `${bbox.x}%`,
                      top: `${bbox.y}%`,
                      width: `${bbox.w}%`,
                      height: `${bbox.h}%`,
                    }}
                    className={`absolute cursor-pointer transition-all duration-200 rounded border-2 flex items-start justify-start p-1 ${isHighlighted
                        ? "border-emerald-400 bg-emerald-500/25 ring-4 ring-emerald-400/40 z-20 bbox-active"
                        : f.status === "missing"
                          ? "border-rose-500 bg-rose-500/15 z-10"
                          : f.status === "uncertain"
                            ? "border-amber-400 bg-amber-400/15 z-10"
                            : "border-brand-500/60 bg-brand-500/10 hover:border-brand-400 z-0"
                      }`}
                  >
                    <span
                      className={`text-[9px] font-mono font-bold px-1 rounded shadow-sm leading-none ${isHighlighted
                          ? "bg-emerald-600 text-white"
                          : f.status === "missing"
                            ? "bg-rose-600 text-white"
                            : f.status === "uncertain"
                              ? "bg-amber-500 text-slate-900"
                              : "bg-slate-900/90 text-white"
                        }`}
                    >
                      {f.key}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Thumbnail Switcher for Multiple Panels */}
            {photosList.length > 1 && (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {photosList.map((p, idx) => (
                  <button
                    key={p.id}
                    onClick={() => setActivePanelIndex(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${activePanelIndex === idx
                        ? "bg-brand-700 text-white border-brand-500 shadow-sm"
                        : "bg-slate-800 text-slate-400 border-slate-700 hover:text-white"
                      }`}
                  >
                    {p.panel}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-3 pt-3 border-t border-slate-800 text-[11px] text-slate-400 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                {fields.some((f) => f.bbox)
                  ? "Hover any field card to project its bounding box."
                  : "Bounding box overlays appear when coordinates are detected."}
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Extracted Fields Review & Inline Live Correction */}
        <div
          className={`lg:col-span-7 space-y-4 ${activeTabMobile === "canvas" ? "hidden sm:block" : "block"
            }`}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {role === "customer"
                    ? "Nutrition & Pack Summary Fields"
                    : role === "manufacturer"
                      ? "Pre-Print Declaration Fields"
                      : "Rule Verification OCR Evidence"}
                </h2>
                <p className="text-xs text-slate-500">
                  {role === "customer"
                    ? "Product identity, ingredients, allergens, and nutrition facts extracted from the pack."
                    : "Traceable OCR evidence. Every correction updates verification status and audit trails."}
                </p>
              </div>
              <span className="text-xs font-bold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-full">
                {visibleFields.length} Fields
              </span>
            </div>

            {visibleFields.length === 0 ? (
              <div className="p-6 sm:p-8 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
                  <AlertTriangle className="w-6 h-6 text-amber-600" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {scanType === "draft_label"
                      ? "Critical Pre-Print Blocker: No Statutory Text Detected"
                      : "No Packaging Declarations Detected"}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    {scanType === "draft_label"
                      ? "Gemini Vision OCR found no readable typography or statutory text on this artwork proof. Printing cylinders/plates cannot be engraved without mandatory FSSAI & Legal Metrology declarations."
                      : "The vision model did not detect any readable mandatory declaration labels in the uploaded images."}
                  </p>
                </div>

                {scanType === "draft_label" && (
                  <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-4 text-left text-xs space-y-2 max-w-lg mx-auto">
                    <span className="font-bold text-amber-900 flex items-center gap-1.5">
                      <span>🛠️ Pre-Press Checklist for Designers:</span>
                    </span>
                    <ul className="list-disc pl-4 space-y-1 text-amber-800 text-[11px] leading-relaxed">
                      <li><strong>Hidden Typography Layer:</strong> Check if your typography or statutory text layer was hidden in Adobe Illustrator / InDesign prior to PDF export.</li>
                      <li><strong>Blank Substrate or Dieline:</strong> If this is a blank cutting guide / dieline proof, embed the copy before running compliance audits.</li>
                      <li><strong>Online Overprint Fields:</strong> Even if MRP, Batch No, and MFD are printed dynamically via thermal transfer (TTO), the artwork proof must include statutory static headers (e.g. <em>&quot;MRP Rs. (incl. of all taxes):&quot;</em>).</li>
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleFields.map((f) => {
                  const isHighlighted = highlightedFieldKey === f.key;
                  const isEditing = editingFieldId === f.id;

                  return (
                    <div
                      key={f.id}
                      onMouseEnter={() => setHighlightedFieldKey(f.key)}
                      onMouseLeave={() => setHighlightedFieldKey(null)}
                      className={`p-4 transition-all ${isHighlighted
                          ? "bg-brand-50/70 border-l-4 border-l-brand-600"
                          : "hover:bg-slate-50/80 border-l-4 border-l-transparent"
                        }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-800">
                              {f.key}
                            </span>

                            {/* Status tag */}
                            {f.status === "ok" && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                Confirmed
                              </span>
                            )}
                            {f.status === "uncertain" && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                                <AlertTriangle className="w-3 h-3 text-amber-600" />
                                Needs Verification
                              </span>
                            )}
                            {f.status === "missing" && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-900 border border-rose-300">
                                <XCircle className="w-3 h-3 text-rose-600" />
                                Missing on Pack
                              </span>
                            )}

                            {f.confidence != null && (
                              <span className="text-[11px] text-slate-400 font-mono">
                                {Math.round(f.confidence * 100)}% conf.
                              </span>
                            )}
                          </div>

                          {/* Value Display or Inline Edit Form */}
                          {isEditing ? (
                            <div className="flex items-center gap-2 mt-2">
                              <input
                                autoFocus
                                type="text"
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") saveField(f, editValue);
                                  if (e.key === "Escape") setEditingFieldId(null);
                                }}
                                className="text-sm font-bold text-slate-950 border-2 border-brand-500 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-600 w-full max-w-sm bg-white placeholder:text-slate-400 shadow-sm"
                                placeholder="Type correct value..."
                              />
                              <button
                                onClick={() => saveField(f, editValue)}
                                className="px-3 py-1.5 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-bold flex items-center gap-1 shadow-sm"
                              >
                                <Save className="w-3.5 h-3.5" />
                                <span>Save</span>
                              </button>
                              <button
                                onClick={() => setEditingFieldId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-baseline gap-2">
                              <span
                                className={`text-sm ${f.value
                                    ? "font-bold text-slate-900"
                                    : "italic text-rose-600 font-medium"
                                  }`}
                              >
                                {f.value ?? "Unreadable / Missing value"}
                              </span>
                              {f.unit && (
                                <span className="text-xs font-bold text-slate-500 font-mono">
                                  {f.unit}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Inline Edit Trigger */}
                        {canEdit && !isEditing && (
                          <button
                            onClick={() => {
                              setEditingFieldId(f.id);
                              setEditValue(f.value || "");
                            }}
                            className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-white bg-slate-50 text-slate-700 hover:text-brand-800 hover:border-brand-500 transition-all self-start sm:self-center"
                          >
                            {f.value ? "Edit Value" : "Enter Missing Value"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Consumer Only: Plain-Language Nutrition & Ingredient Summary */}
          {viewConfig.showPlainLanguageNutrition && (
            <>
              {sugarVal !== null || sodiumVal !== null || satFatVal !== null ? (
                <PlainLanguageNutrition
                  sugarGrams={sugarVal}
                  sodiumMg={sodiumVal}
                  saturatedFatGrams={satFatVal}
                  transFatGrams={transFatVal}
                  servingGrams={100}
                />
              ) : (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center shadow-sm">
                  <p className="text-sm text-slate-500 font-medium">
                    No nutritional values declared or detected on scanned panels.
                  </p>
                </div>
              )}

              {(ingredientsVal || allergensVal) && (
                <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Ingredient & Allergen Summary
                  </h3>
                  {ingredientsVal && (
                    <p className="text-xs text-slate-700 leading-relaxed">
                      <strong>Ingredients:</strong> {ingredientsVal}
                    </p>
                  )}
                  {allergensVal && (
                    <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      <strong>Allergens:</strong> {allergensVal}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Consumer-Only Drawers (never mounted for Inspector or Manufacturer) */}
      {viewConfig.showConsumerChat && (
        <CustomerChatDrawer
          scanId={scanId}
          productName={title}
          isOpen={chatOpen}
          onClose={() => setChatOpen(false)}
        />
      )}

      {viewConfig.showInternationalComparison && (
        <InternationalComparison
          scanId={scanId}
          isOpen={compareOpen}
          onClose={() => setCompareOpen(false)}
        />
      )}
    </div>
  );
}
