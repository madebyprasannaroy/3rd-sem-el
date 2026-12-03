"use client";
import RecallGuard from "@/components/supply-chain/RecallGuard";
import { scanCacheKey } from "@/lib/localScanCache";

import { useEffect, useState } from "react";
import { readEvidence } from "@/core/customer/evidence";
import { nutrient } from "@/core/customer/analysis";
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
import { canonicalizeFieldKey, parseQrPayload } from "@/core/fieldCanonical";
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
import {
  getOfflineInspection,
  getInspectionPhotos,
  updateOfflineInspection,
  saveOfflineInspection,
  saveInspectionPhotos,
  enqueueForSync,
} from "@/lib/offline/offlineInspectionStore";

export interface Field {
  id: string;
  key: string;
  value: string | null;
  unit: string | null;
  confidence: number | null;
  status: string;
  panel_source?: string;
  bbox?: { x: number; y: number; w: number; h: number };
}

export interface Photo {
  id: string;
  panel: string;
  url: string | null;
}

interface EnhancedScanViewProps {
  userId?: string;
  scanId: string;
  role?: Role;
  initialTitle?: string | null;
  initialStatus: string;
  initialFields: Field[];
  photos: Photo[];
  canEdit: boolean;
  initialScanType?: string | null;
}

function parseNutrientNumber(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^<\s*/, "").trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function toBboxPct(rawBox?: [number, number, number, number]): Field["bbox"] | undefined {
  if (!Array.isArray(rawBox) || rawBox.length !== 4) return undefined;
  const [ymin, xmin, ymax, xmax] = rawBox;
  if (![ymin, xmin, ymax, xmax].every((n) => typeof n === "number" && Number.isFinite(n))) {
    return undefined;
  }
  const x = Math.max(0, Math.min(99, Math.round(xmin / 10)));
  const y = Math.max(0, Math.min(99, Math.round(ymin / 10)));
  const w = Math.max(1, Math.min(100 - x, Math.round((xmax - xmin) / 10)));
  const h = Math.max(1, Math.min(100 - y, Math.round((ymax - ymin) / 10)));
  return { x, y, w, h };
}

export default function EnhancedScanView({
  userId,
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

  // Hydrate from localStorage + IndexedDB while preserving Postgres UUIDs when present
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem(scanCacheKey(scanId));
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.scanType) setScanType(parsed.scanType);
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
          setPhotosList((prev) => {
            if (prev.length > 0 && prev.some((p) => p.url)) return prev;
            return parsed.photos.map((p: any, idx: number) => ({
              id: `local-p-${idx}`,
              panel: p.panel,
              url: p.dataUrl,
            }));
          });
        }

        getPhotosFromIndexedDB(scanId).then((idbPhotos) => {
          if (idbPhotos && idbPhotos.length > 0) {
            setPhotosList((prev) => {
              if (prev.length > 0 && prev.some((p) => p.url)) return prev;
              return idbPhotos.map((p, idx) => ({
                id: `idb-p-${idx}`,
                panel: p.panel,
                url: p.dataUrl,
              }));
            });
          }
        });

        if (
          parsed.extraction?.fields &&
          Array.isArray(parsed.extraction.fields) &&
          parsed.extraction.fields.length > 0
        ) {
          setFields((prev) => {
            if (prev.length > 0) {
              // Preserve server Postgres UUIDs while merging bounding_box & panel_source
              const metaByKey = new Map<string, { bbox?: Field["bbox"]; panel_source?: string }>();
              for (const lf of parsed.extraction.fields) {
                metaByKey.set(canonicalizeFieldKey(lf.key), {
                  bbox: toBboxPct(lf.bounding_box),
                  panel_source: lf.panel_source,
                });
              }
              return prev.map((dbField) => {
                const meta = metaByKey.get(canonicalizeFieldKey(dbField.key));
                return {
                  ...dbField,
                  bbox: dbField.bbox ?? meta?.bbox,
                  panel_source: dbField.panel_source ?? meta?.panel_source,
                };
              });
            }
            return parsed.extraction.fields.map((f: any, idx: number) => ({
              id: `f-${idx + 1}`,
              key: f.key,
              value: f.value,
              unit: f.unit || null,
              confidence: f.confidence,
              status: f.status,
              panel_source: f.panel_source,
              bbox: toBboxPct(f.bounding_box),
            }));
          });
        }
      }
    } catch (e) {
      console.warn("Failed to load local scan storage:", e);
    } finally {
      setHydrated(true);
    }

    // Fallback hydration from IndexedDB offline inspection store (survives localStorage pruning)
    getOfflineInspection(scanId)
      .then((rec) => {
        if (!rec || (userId && rec.ownerId !== userId)) return;
        if(rec.serverId && rec.serverId!==scanId){window.location.replace(`/scan/${rec.serverId}`);return;}
        if (rec.title) setTitle((prev) => (prev === "New Package Scan" ? rec.title : prev));
        if (rec.scanType) setScanType((prev) => prev || rec.scanType);
        if (rec.rawOcrText) setRawOcrText((prev) => prev || rec.rawOcrText || null);
        if (rec.extractionSource === "offline_tesseract") {
          setExtractionSource("offline_tesseract");
        }
        if (rec.legalMetrologyReport) {
          setLegalMetrologyReport((prev) => prev || rec.legalMetrologyReport || null);
        }
        if (rec.antiCounterfeit) {
          setAntiCounterfeit((prev) => prev || rec.antiCounterfeit);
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
            panel_source: f.panel_source,
          }));
        });
      })
      .catch(() => {});

    getInspectionPhotos(scanId)
      .then(async (offlinePhotos) => {
        const record=await getOfflineInspection(scanId);
        if(userId && record?.ownerId!==userId)return;
        if (!offlinePhotos || offlinePhotos.length === 0) return;
        setPhotosList((prev) => {
          if (prev.length > 0 && prev.some((p) => p.url)) return prev;
          return offlinePhotos.map((p, idx) => ({
            id: `offline-p-${idx}`,
            panel: p.panel,
            url: p.dataUrl,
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

  async function handleRefreshAntiCounterfeit(context?: {
    city?: string;
    barcode?: string;
    batchNumber?: string;
  }) {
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
          try {
            const saved = localStorage.getItem(scanCacheKey(scanId));
            if (saved) {
              const parsed = JSON.parse(saved);
              parsed.anti_counterfeit = data.assessment;
              localStorage.setItem(scanCacheKey(scanId), JSON.stringify(parsed));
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
          if (!row?.id) return;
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
            setAntiCounterfeit((prev) => {
              const recomputed = evaluateAntiCounterfeit(
                fields.map((f) => ({ key: f.key, value: f.value })),
                { geoLocation: row.geo_location || undefined },
                DEFAULT_MASTER_TEMPLATES
              );
              return {
                ...recomputed,
                authenticity_score: row.authenticity_score,
                verdict: row.verdict,
                flags: row.flags || [],
                matched_brand: prev?.matched_brand ?? recomputed.matched_brand,
                matched_template_id: prev?.matched_template_id ?? recomputed.matched_template_id,
              };
            });
          }
        }
      )
      .subscribe();

    return () => {
      sb.removeChannel(ch);
    };
  }, [scanId, fields]);

  useEffect(() => {
    if(!/^[0-9a-f-]{36}$/i.test(scanId)||editingFieldId)return;
    const controller=new AbortController();let active=true;
    const refresh=async()=>{try{const response=await fetch(`/api/scans/${scanId}/snapshot`,{cache:"no-store",signal:controller.signal});if(!response.ok)return;const data=await response.json();if(!active)return;setStatus(data.record.status);setFields(projectScanFieldsForRole((data.fields??[]).filter((f:Field)=>!f.key.startsWith("review_")&&!f.key.includes("ocr_text")).map((f:Field&{bounding_box?:[number,number,number,number]})=>({...f,bbox:toBboxPct(f.bounding_box)})),role));setPhotosList(data.photos??[]);setLegalMetrologyReport(null);}catch{/* Retain the last source-linked snapshot. */}};
    const wake=()=>{void refresh();};window.addEventListener("online",wake);window.addEventListener("focus",wake);const timer=window.setInterval(wake,60000);void refresh();
    return()=>{active=false;controller.abort();window.clearInterval(timer);window.removeEventListener("online",wake);window.removeEventListener("focus",wake);};
  },[scanId,role,editingFieldId]);

  async function saveField(f: Field, newValue: string) {
    if (newValue === f.value) {
      setEditingFieldId(null);
      return;
    }
    setSaveMessage("Saving correction…");

    const updatedFields = fields.map((item) =>
      item.id === f.id ? { ...item, value: newValue, status: "ok", confidence: 1 } : item
    );

    const recomputeLocalAndPersist = async (queue = false) => {
      let savedOnDevice=false;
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
        const saved = localStorage.getItem(scanCacheKey(scanId));
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.extraction?.fields) {
            parsed.extraction.fields = parsed.extraction.fields.map((item: any) =>
              item.key === f.key ? { ...item, value: newValue, status: "ok", confidence: 1 } : item
            );
          }
          parsed.legal_metrology_report = updatedReport;
          localStorage.setItem(scanCacheKey(scanId), JSON.stringify(parsed));
          savedOnDevice=true;
        }
      } catch {}

      try {
        const existing=await getOfflineInspection(scanId);
        const durableFields=updatedFields.map(item=>({key:item.key,value:item.value,unit:item.unit,confidence:item.confidence??1,status:item.status,panel_source:item.panel_source??"unknown",correctedValue:item.id===f.id?newValue:existing?.fields.find(old=>old.key===item.key)?.correctedValue,reviewed:item.id===f.id}));
        if(existing&&(!userId||existing.ownerId===userId)){await updateOfflineInspection(scanId,{fields:durableFields,legalMetrologyReport:updatedReport,...(queue?{synced:false}:{})});savedOnDevice=true;}
        else if(queue&&userId&&role!=="inspector"){
          await saveOfflineInspection({id:scanId,ownerId:userId,serverId:/^[0-9a-f-]{36}$/i.test(scanId)?scanId:undefined,title,scanType:scanType==="draft_label"?"draft_label":"product",status:"needs_review",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),extractionSource:extractionSource==="offline_tesseract"?"offline_tesseract":"online_gemini",fields:durableFields,synced:false,legalMetrologyReport:updatedReport});
          const cachedPhotos=await getPhotosFromIndexedDB(scanId);if(cachedPhotos)await saveInspectionPhotos(scanId,cachedPhotos);savedOnDevice=true;
        }
        if(queue&&userId&&role!=="inspector")await enqueueForSync(scanId);
      } catch {}
      return savedOnDevice;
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
      setFields(updatedFields);
      const kept=await recomputeLocalAndPersist(true);
      setSaveMessage(kept ? `Updated ${f.key} on this device. Reconnect to sync or retry saving.` : `Could not save ${f.key}. Keep this page open and retry.`);
      setTimeout(() => setSaveMessage(null), 3000);
    } finally {
      setEditingFieldId(null);
    }
  }

  if (hydrated && fields.length === 0 && photosList.length === 0) {
    return (
      <div className="bg-white p-8 rounded-2xl border border-slate-200 shadow-sm text-center max-w-xl mx-auto my-12 space-y-4">
        <div className="w-12 h-12 rounded-full bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Scan not found or no fields extracted yet</h2>
        <p className="text-sm text-slate-600">
          This scan record does not contain any extracted packaging fields or uploaded panel images.
        </p>
        <div className="pt-2">
          <Link
            href="/scan/new"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-sm transition-all"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Packaging Images</span>
          </Link>
        </div>
      </div>
    );
  }

  const currentPhoto = photosList[activePanelIndex] || photosList[0];
  const visibleFields = projectScanFieldsForRole(fields, role);

  // Filter bounding boxes strictly to the active panel (or all fields when full_pack or single photo)
  const activePanel = currentPhoto?.panel || "full_pack";
  const overlayFields = visibleFields.filter((f) => {
    if (!f.bbox) return false;
    if (activePanel === "full_pack") return true;
    if (photosList.length === 1 && activePanel === "front") return true;
    if (!f.panel_source || f.panel_source === "unknown") return activePanel === "front";
    return f.panel_source === activePanel;
  });

  // Prioritize total_sugar_g / sugar_per_100g before generic sugar; parse safely without NaN
  const sugarField =
    fields.find((f) => f.key.toLowerCase() === "total_sugar_g")?.value ||
    fields.find((f) => f.key.toLowerCase() === "sugar_per_100g")?.value ||
    fields.find((f) => f.key.toLowerCase().includes("sugar") && !f.key.toLowerCase().includes("added"))?.value ||
    fields.find((f) => f.key.toLowerCase().includes("sugar"))?.value;
  const sodiumField =
    fields.find((f) => f.key.toLowerCase() === "sodium_mg")?.value ||
    fields.find((f) => f.key.toLowerCase().includes("sodium"))?.value;
  const satFatField = fields.find((f) => f.key.toLowerCase().includes("saturated_fat"))?.value;
  const transFatField = fields.find((f) => f.key.toLowerCase().includes("trans_fat"))?.value;
  const ingredientsVal = fields.find((f) => f.key === "ingredients")?.value;
  const allergensVal = fields.find((f) => f.key === "allergens")?.value;

  const normalizedEvidence=readEvidence(fields).evidence;
  const basisLabel=normalizedEvidence.basis==="unknown"?"Nutrition basis not confirmed":normalizedEvidence.basis==="serving"?`Per serving (${normalizedEvidence.servingSize||"size not confirmed"})`:`Per ${normalizedEvidence.basis==="100ml"?"100 ml":"100 g"}`;
  const sugarVal = nutrient(normalizedEvidence.sugar,"g");
  const sodiumVal = nutrient(normalizedEvidence.sodium,"mg");
  const satFatVal = nutrient(normalizedEvidence.saturatedFat,"g");
  const transFatVal = nutrient(normalizedEvidence.transFat,"g");

  const qrRawField = fields.find((f) => canonicalizeFieldKey(f.key) === "qr_code_data")?.value;
  const parsedQrItems = qrRawField
    ? qrRawField
        .split(" | ")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => parseQrPayload(s))
    : [];

  return (
    <div className="space-y-6">
      {/* Role-Scoped Title Banner */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition-all duration-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5" />
            {viewConfig.portalName} • {viewConfig.portalSubtitle}
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-0.5">{title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {viewConfig.showConsumerChat && (
            <button
              type="button"
              onClick={() => setChatOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-semibold transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
              <span>Ask Assistant</span>
            </button>
          )}
          {viewConfig.showInternationalComparison && (
            <button
              type="button"
              onClick={() => setCompareOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-semibold transition-colors"
            >
              <Globe2 className="w-3.5 h-3.5 text-sky-600" />
              <span>Compare UK/EU</span>
            </button>
          )}
          {viewConfig.showReportExport && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold shadow-sm transition-colors"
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

      {role==="customer"&&<RecallGuard identifier={normalizedEvidence.batch} customer/>}
      {/* Inspector Only: Anti-Counterfeit & Fake Product Detection Shield */}
      {viewConfig.showAntiCounterfeit && (
        <RecallGuard identifier={normalizedEvidence.batch}><AntiCounterfeitShield
          assessment={antiCounterfeit}
          scanId={scanId}
          qrPayloads={parsedQrItems}
          onRefresh={handleRefreshAntiCounterfeit}
        /></RecallGuard>
      )}

      {/* Inspector & Manufacturer Only: Offline Extraction Source & Raw OCR Transcript */}
      {viewConfig.showRawOcrEvidence && extractionSource === "offline_tesseract" && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-white border border-amber-200 flex items-center justify-center shrink-0">
                <span className="text-lg">📡</span>
              </div>
              <div>
                <span className="text-xs font-bold text-amber-900">
                  Auto-Offline Extraction — Local Tesseract OCR & Encoded Rules
                </span>
                <p className="text-[11px] text-amber-800 mt-0.5">
                  Processed locally using Tesseract.js OCR and deterministic Legal Metrology rules.
                  Low-confidence or missing fields are flagged for manual review and auto-sync when online.
                </p>
              </div>
            </div>
            {rawOcrText && (
              <button
                type="button"
                onClick={() => setShowRawOcr((v) => !v)}
                className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100 text-amber-900 border border-amber-200 shrink-0 transition-colors"
              >
                {showRawOcr ? "Hide Raw OCR" : "View Raw OCR"}
              </button>
            )}
          </div>
          {showRawOcr && rawOcrText && (
            <pre className="text-[11px] font-mono bg-white text-slate-800 p-3 rounded-lg border border-amber-200 max-h-56 overflow-auto whitespace-pre-wrap">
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
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-mono uppercase bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-bold">
              Scan ID: {scanId.substring(0, 8)}…
            </span>
            <span
              className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                status === "completed"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : status === "needs_review"
                    ? "bg-amber-50 text-amber-700 border-amber-200"
                    : status === "processing"
                      ? "bg-sky-50 text-sky-700 border-sky-200 animate-pulse"
                      : status === "failed"
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : "bg-slate-100 text-slate-700 border-slate-200"
              }`}
            >
              {status.toUpperCase()}
            </span>
            {scanType === "draft_label" ? (
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full border bg-indigo-50 text-indigo-700 border-indigo-200">
                📐 Pre-Print Proof (1:1 Artwork)
              </span>
            ) : (
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full border bg-slate-100 text-slate-700 border-slate-200">
                Commercial Pack Scan
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {canEdit
              ? "Click any field or bounding box to correct and sync live."
              : "Read-only inspection view."}
          </p>
        </div>

        {saveMessage && (
          <div className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>{saveMessage}</span>
          </div>
        )}

        {/* Mobile Tab Switcher */}
        <div className="flex sm:hidden w-full border-t border-slate-100 pt-3 gap-2">
          <button
            onClick={() => setActiveTabMobile("fields")}
            className={`flex-1 py-1.5 text-xs font-bold rounded-lg ${
              activeTabMobile === "fields"
                ? "bg-emerald-600 text-white"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            Fields ({visibleFields.length})
          </button>
          <button
            onClick={() => setActiveTabMobile("canvas")}
            className={`flex-1 py-1.5 text-xs font-bold rounded-lg ${
              activeTabMobile === "canvas"
                ? "bg-emerald-600 text-white"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            Image Canvas ({photosList.length})
          </button>
        </div>
      </div>

      {/* Main Split-Screen Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Crisp Light Mode Image Canvas & Shrink-Wrapped Bounding Box Overlay */}
        <div
          className={`lg:col-span-5 space-y-4 ${
            activeTabMobile === "fields" ? "hidden sm:block" : "block"
          }`}
        >
          <div className="bg-white rounded-2xl p-4 text-slate-900 shadow-sm border border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold flex items-center gap-1.5 text-slate-800">
                <ImageIcon className="w-4 h-4 text-emerald-600" />
                <span>Panel Image & Bounding Boxes</span>
              </span>
              <span className="text-[11px] text-slate-500 capitalize">
                Panel: <strong className="text-slate-800">{currentPhoto?.panel || "Front"}</strong>
              </span>
            </div>

            {/* Shrink-wrapped image container so percentage bboxes align pixel-accurately */}
            <div className="w-full rounded-xl bg-slate-100 border border-slate-200 p-2.5 flex items-center justify-center min-h-[280px]">
              {currentPhoto?.url ? (
                <div className="relative inline-block max-w-full overflow-hidden rounded-lg">
                  <img
                    src={currentPhoto.url}
                    alt={currentPhoto.panel}
                    className="block max-h-[540px] w-auto max-w-full h-auto rounded-lg select-none shadow-sm"
                  />

                  {overlayFields.map((f) => {
                    const rawBbox = f.bbox!;
                    const x = Math.max(0, Math.min(99, rawBbox.x));
                    const y = Math.max(0, Math.min(99, rawBbox.y));
                    const w = Math.max(1, Math.min(100 - x, rawBbox.w));
                    const h = Math.max(1, Math.min(100 - y, rawBbox.h));
                    const isHighlighted = highlightedFieldKey === f.key;
                    const pillHorizontal = x > 65 ? "right-0" : "left-0";
                    const pillVertical = y < 8 ? "top-full mt-1" : "-top-5";

                    return (
                      <div
                        key={f.id}
                        onMouseEnter={() => setHighlightedFieldKey(f.key)}
                        onMouseLeave={() => setHighlightedFieldKey(null)}
                        onClick={() => {
                          setHighlightedFieldKey(f.key);
                          if (canEdit) {
                            setEditingFieldId(f.id);
                            setEditValue(f.value || "");
                          }
                        }}
                        style={{
                          left: `${x}%`,
                          top: `${y}%`,
                          width: `${w}%`,
                          height: `${h}%`,
                        }}
                        className={`absolute cursor-pointer transition-all duration-200 rounded border-2 ${
                          isHighlighted
                            ? "border-emerald-600 bg-emerald-500/20 ring-4 ring-emerald-500/30 z-20 bbox-active"
                            : f.status === "missing"
                              ? "border-rose-500 bg-rose-500/15 z-10"
                              : f.status === "uncertain"
                                ? "border-amber-500 bg-amber-400/15 z-10"
                                : "border-emerald-500/60 bg-emerald-500/10 hover:border-emerald-600 z-0"
                        }`}
                      >
                        <span
                          className={`absolute ${pillHorizontal} ${pillVertical} whitespace-nowrap pointer-events-none text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shadow-sm leading-none ${
                            isHighlighted
                              ? "bg-emerald-600 text-white"
                              : f.status === "missing"
                                ? "bg-rose-600 text-white"
                                : f.status === "uncertain"
                                  ? "bg-amber-500 text-white"
                                  : "bg-slate-900/85 text-white"
                          }`}
                        >
                          {f.key}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="w-full py-16 flex flex-col items-center justify-center text-center text-slate-500">
                  <div className="w-16 h-16 rounded-2xl bg-white border border-slate-200 flex items-center justify-center mb-3 text-slate-400 shadow-sm">
                    <ImageIcon className="w-8 h-8" />
                  </div>
                  <span className="text-sm font-semibold text-slate-700">
                    {currentPhoto?.panel?.toUpperCase() || "PACKAGE PANEL"}
                  </span>
                  <span className="text-xs text-slate-500 mt-1">
                    OCR extraction bounding box canvas
                  </span>
                </div>
              )}
            </div>

            {/* Thumbnail Switcher for Multiple Panels */}
            {photosList.length > 1 && (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {photosList.map((p, idx) => (
                  <button
                    key={p.id}
                    onClick={() => setActivePanelIndex(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border capitalize transition-all ${
                      activePanelIndex === idx
                        ? "bg-emerald-600 text-white border-emerald-600 shadow-sm"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {p.panel}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-3 pt-3 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-600" />
                {overlayFields.length > 0
                  ? `Showing ${overlayFields.length} bounding box${overlayFields.length > 1 ? "es" : ""} on ${activePanel} panel.`
                  : fields.some((f) => f.bbox)
                    ? "Select the matching panel tab to view its bounding boxes."
                    : "Bounding box overlays appear when coordinates are detected."}
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Extracted Fields Review & Inline Live Correction */}
        <div
          className={`lg:col-span-7 space-y-4 ${
            activeTabMobile === "canvas" ? "hidden sm:block" : "block"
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
                    : "Review and correct extracted label fields."}
                </p>
              </div>
              <span className="text-xs font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-full">
                {visibleFields.length} Fields
              </span>
            </div>

            {visibleFields.length === 0 ? (
              <div className="p-6 sm:p-8 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {scanType === "draft_label"
                      ? "Critical Pre-Print Blocker: No Statutory Text Detected"
                      : "No Packaging Declarations Detected"}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
                    {scanType === "draft_label"
                      ? "Vision OCR found no readable typography or statutory text on this artwork proof. Printing plates cannot be engraved without mandatory FSSAI & Legal Metrology declarations."
                      : "The vision model did not detect any readable mandatory declaration labels in the uploaded images."}
                  </p>
                </div>

                {scanType === "draft_label" && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-left text-xs space-y-2 max-w-lg mx-auto">
                    <span className="font-bold text-amber-900 flex items-center gap-1.5">
                      <span>🛠️ Pre-Press Checklist for Designers:</span>
                    </span>
                    <ul className="list-disc pl-4 space-y-1 text-amber-800 text-[11px] leading-relaxed">
                      <li>
                        <strong>Hidden Typography Layer:</strong> Check if your typography or statutory text layer was hidden in Adobe Illustrator / InDesign prior to PDF export.
                      </li>
                      <li>
                        <strong>Blank Substrate or Dieline:</strong> If this is a blank cutting guide / dieline proof, embed the copy before running compliance audits.
                      </li>
                      <li>
                        <strong>Online Overprint Fields:</strong> Include statutory static headers (e.g. <em>&quot;MRP Rs. (incl. of all taxes):&quot;</em>) even when MRP/Batch/MFD are thermal overprinted.
                      </li>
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
                      className={`p-4 transition-all duration-150 ${
                        isHighlighted
                          ? "bg-emerald-50/70 border-l-4 border-l-emerald-600"
                          : "hover:bg-slate-50 border-l-4 border-l-transparent"
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-800">
                              {f.key}
                            </span>

                            {f.status === "ok" && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                Confirmed
                              </span>
                            )}
                            {f.status === "uncertain" && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                <AlertTriangle className="w-3 h-3 text-amber-600" />
                                Needs Verification
                              </span>
                            )}
                            {f.status === "missing" && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                                <XCircle className="w-3 h-3 text-rose-600" />
                                Missing on Pack
                              </span>
                            )}

                            {f.confidence != null && (
                              <span className="text-[11px] text-slate-500 font-mono">
                                {Math.round(f.confidence * 100)}% conf.
                              </span>
                            )}
                          </div>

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
                                className="text-sm font-semibold text-slate-900 border-2 border-emerald-600 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-600 w-full max-w-sm bg-white placeholder:text-slate-400"
                                placeholder="Type correct value..."
                              />
                              <button
                                onClick={() => saveField(f, editValue)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 shadow-sm"
                              >
                                <Save className="w-3.5 h-3.5" />
                                <span>Save</span>
                              </button>
                              <button
                                onClick={() => setEditingFieldId(null)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-baseline gap-2">
                              <span
                                className={`text-sm ${
                                  f.value
                                    ? "font-semibold text-slate-900"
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

                        {canEdit && !isEditing && (
                          <button
                            onClick={() => {
                              setEditingFieldId(f.id);
                              setEditValue(f.value || "");
                            }}
                            className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-white bg-slate-50 text-slate-700 hover:text-emerald-700 hover:border-emerald-300 transition-all self-start sm:self-center"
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
                <PlainLanguageNutrition basisLabel={basisLabel}
                  sugarGrams={sugarVal}
                  sodiumMg={sodiumVal}
                  saturatedFatGrams={satFatVal}
                  transFatGrams={transFatVal}
                  servingGrams={100}
                />
              ) : (
                <div className="bg-white rounded-xl border border-slate-200 p-6 text-center shadow-sm">
                  <p className="text-sm text-slate-600 font-medium">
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

      {/* Consumer-Only Drawers */}
      {viewConfig.showConsumerChat && (
        <CustomerChatDrawer
          scanId={scanId}
          productName={title}
          fields={fields}
          isOpen={chatOpen}
          onClose={() => setChatOpen(false)}
        />
      )}

      {viewConfig.showInternationalComparison && (
        <InternationalComparison
          scanId={scanId}
          fields={fields}
          productTitle={title}
          isOpen={compareOpen}
          onClose={() => setCompareOpen(false)}
        />
      )}
    </div>
  );
}
