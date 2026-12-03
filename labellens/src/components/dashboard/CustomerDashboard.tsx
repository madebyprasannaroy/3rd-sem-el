"use client";
import RecallGuard from "@/components/supply-chain/RecallGuard";
import { scanCacheKey, scanListKey } from "@/lib/localScanCache";

import { useState, useEffect } from "react";
import { readEvidence } from "@/core/customer/evidence";
import { nutrient } from "@/core/customer/analysis";
import Link from "next/link";
import {
  Camera,
  QrCode,
  MessageSquare,
  Globe2,
  Sparkles,
  ChevronRight,
  Clock,
  Utensils,
} from "lucide-react";
import type { ScanRow } from "@/components/LiveScanList";
import { filterScansForRole } from "@/core/roleView";
import PlainLanguageNutrition from "./PlainLanguageNutrition";
import CustomerChatDrawer from "./CustomerChatDrawer";
import InternationalComparison from "./InternationalComparison";

interface CustomerDashboardProps {
  initialScans: ScanRow[];
  userId: string;
}

interface PackSummarySnapshot {
  basisLabel?: string;
  sugarGrams: number | null;
  sodiumMg: number | null;
  saturatedFatGrams: number | null;
  transFatGrams: number | null;
  ingredients: string | null;
  allergens: string | null;
  netQuantity: string | null;
}

interface ExtractedFieldMinimal {
  key: string;
  value: string | null;
  unit?: string | null;
}

const EMPTY_SUMMARY: PackSummarySnapshot = {
  sugarGrams: null,
  sodiumMg: null,
  saturatedFatGrams: null,
  transFatGrams: null,
  ingredients: null,
  allergens: null,
  netQuantity: null,
};

function parseNutrientNumber(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^<\s*/, "").trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function derivePackSummary(fields: ExtractedFieldMinimal[]): PackSummarySnapshot {
  if (!fields || fields.length === 0) return EMPTY_SUMMARY;

  const e=readEvidence(fields.map((f,index)=>({...f,id:String(index),unit:f.unit??null,confidence:null,status:"uncertain"}))).evidence;
  return {sugarGrams:nutrient(e.sugar,"g"),sodiumMg:nutrient(e.sodium,"mg"),saturatedFatGrams:nutrient(e.saturatedFat,"g"),transFatGrams:nutrient(e.transFat,"g"),ingredients:e.ingredients||null,allergens:e.allergens||null,netQuantity:e.netQuantity||null,basisLabel:e.basis==="unknown"?"Nutrition basis not confirmed":e.basis==="serving"?`Per serving (${e.servingSize||"size not confirmed"})`:`Per ${e.basis==="100ml"?"100 ml":"100 g"}`};
}

export default function CustomerDashboard({ initialScans, userId }: CustomerDashboardProps) {
  const [scans, setScans] = useState<ScanRow[]>(() => filterScansForRole(initialScans, "customer"));
  const [chatOpen, setChatOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [selectedScanId, setSelectedScanId] = useState<string>(
    filterScansForRole(initialScans, "customer")[0]?.id || ""
  );
  const [selectedFields, setSelectedFields] = useState<ExtractedFieldMinimal[]>([]);
  const [packSummary, setPackSummary] = useState<PackSummarySnapshot>(EMPTY_SUMMARY);

  const selectedScan = scans.find((s) => s.id === selectedScanId) || scans[0];

  // Merge locally scanned consumer packs only (strictly exclude draft_label proofs)
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const stored = localStorage.getItem(scanListKey());
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const localScans = filterScansForRole(
            parsed.map((item: any) => ({
              id: item.id,
              owner_id: userId,
              title: item.title,
              scan_type: item.scanType || "product",
              status: item.status || "needs_review",
              created_at: item.createdAt,
            })),
            "customer"
          );

          setScans((prev) => {
            const map = new Map<string, ScanRow>();
            localScans.forEach((s) => map.set(s.id, s));
            prev.forEach((s) => {
              if (!map.has(s.id)) map.set(s.id, s);
            });
            const merged = filterScansForRole(Array.from(map.values()), "customer");
            setSelectedScanId((curr) => curr || merged[0]?.id || "");
            return merged;
          });
        }
      }
    } catch (e) {
      console.warn("Failed to load local scan list:", e);
    }
  }, [userId]);

  // Load nutrition & ingredient summary for the currently selected consumer scan
  useEffect(() => {
    if (!selectedScanId) {
      setSelectedFields([]);
      setPackSummary(EMPTY_SUMMARY);
      return;
    }

    let cancelled = false;

    const loadFields = async () => {
      if(navigator.onLine){try{const response=await fetch(`/api/scans/${selectedScanId}/fields`,{cache:"no-store"});if(response.ok){const data=await response.json();const fields:ExtractedFieldMinimal[]=data.fields??[];if(!cancelled){setSelectedFields(fields);setPackSummary(derivePackSummary(fields));}return;}}catch{}}

      if (typeof window !== "undefined") {
        try {
          const raw = localStorage.getItem(scanCacheKey(selectedScanId));
          if (raw) {
            const parsed = JSON.parse(raw);
            const fields: ExtractedFieldMinimal[] = parsed?.extraction?.fields || [];
            if (fields.length > 0) {
              if (!cancelled) {
                setSelectedFields(fields);
                setPackSummary(derivePackSummary(fields));
              }
              return;
            }
          }
        } catch {}
      }

      // Fetch from Supabase API when not cached in localStorage
      try {
        const res = await fetch(`/api/scans/${selectedScanId}/fields`);
        if (res.ok) {
          const data = await res.json();
          const dbFields: ExtractedFieldMinimal[] = Array.isArray(data?.fields) ? data.fields : [];
          if (!cancelled) {
            setSelectedFields(dbFields);
            setPackSummary(derivePackSummary(dbFields));
          }
          return;
        }
      } catch {}

      if (!cancelled) {
        setSelectedFields([]);
        setPackSummary(EMPTY_SUMMARY);
      }
    };

    void loadFields();
    const wake=()=>{void loadFields();};const timer=window.setInterval(wake,15000);window.addEventListener("focus",wake);window.addEventListener("online",wake);
    return () => {
      window.clearInterval(timer);window.removeEventListener("focus",wake);window.removeEventListener("online",wake);
      cancelled = true;
    };
  }, [selectedScanId]);

  const panels = [
    { name: "Front Panel", desc: "Brand, name & net weight" },
    { name: "Ingredients", desc: "Formulation & palm oil check" },
    { name: "Nutrition", desc: "Sugar, salt & trans-fat table" },
    { name: "Declarations", desc: "MRP, dates & FSSAI lic. no" },
  ];

  return (
    <div className="space-y-6">
      <RecallGuard identifier={readEvidence(selectedFields.map((field,index)=>({...field,id:String(index),unit:field.unit??null,confidence:null,status:"uncertain"}))).evidence.batch} customer/>
      {/* Hero Quick-Capture Banner */}
      <div className="bg-gradient-to-br from-emerald-600 via-emerald-700 to-teal-700 rounded-2xl p-6 text-white shadow-md relative overflow-hidden">
        <div className="absolute -right-12 -bottom-12 w-64 h-64 bg-white/10 rounded-full blur-2xl pointer-events-none" />
        <div className="max-w-2xl relative z-10">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-emerald-50 text-xs font-semibold mb-3 border border-white/20">
            <Sparkles className="w-3.5 h-3.5 text-amber-200" />
            <span>Consumer Portal • Nutrition &amp; Pack Summary</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Customer Label Verification
          </h1>
          <p className="text-emerald-50/90 text-sm mt-2 leading-relaxed">
            Upload label images to review declarations and nutrition.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              href="/scan/new"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white text-emerald-900 hover:bg-emerald-50 font-bold text-sm shadow-sm transition-all active:scale-[0.98]"
            >
              <Camera className="w-4 h-4 text-emerald-700" />
              <span>Start New Pack Scan</span>
            </Link>

            <button
              type="button"
              disabled={!selectedScan}
              onClick={() => {
                if (!selectedScanId && scans[0]?.id) setSelectedScanId(scans[0].id);
                setChatOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 border border-white/25 text-white font-semibold text-sm transition-all"
            >
              <MessageSquare className="w-4 h-4 text-emerald-100" />
              <span>Ask Label Assistant</span>
            </button>

            <button
              type="button"
              disabled={!selectedScan}
              onClick={() => {
                if (!selectedScanId && scans[0]?.id) setSelectedScanId(scans[0].id);
                setCompareOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 border border-white/25 text-white font-semibold text-sm transition-all"
            >
              <Globe2 className="w-4 h-4 text-sky-100" />
              <span>Compare with UK/EU</span>
            </button>
          </div>
        </div>

        {/* 4 Panel Guidance Grid */}
        <div className="mt-6 pt-5 border-t border-white/15 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {panels.map((p, i) => (
            <div key={i} className="bg-white/10 rounded-xl p-3 border border-white/15">
              <span className="text-[10px] text-emerald-100 font-bold uppercase tracking-wider block">
                Panel {i + 1}
              </span>
              <span className="text-xs font-semibold text-white block mt-0.5">{p.name}</span>
              <span className="text-[11px] text-emerald-50/80 block mt-0.5">{p.desc}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Deterministic Plain-Language Nutrition Breakdown */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700">
            Consumer Nutrition &amp; Pack Summary
          </h2>
          {selectedScan ? (
            <span className="text-xs text-slate-600">
              Showing insights for:{" "}
              <strong className="text-slate-900">{selectedScan.title || "Selected Scan"}</strong>
            </span>
          ) : (
            <span className="text-xs text-slate-500">Scan a product pack to view nutrition breakdown</span>
          )}
        </div>

        <PlainLanguageNutrition
          sugarGrams={packSummary.sugarGrams}
          sodiumMg={packSummary.sodiumMg}
          saturatedFatGrams={packSummary.saturatedFatGrams}
          transFatGrams={packSummary.transFatGrams}
          basisLabel={packSummary.basisLabel}
          servingGrams={100}
        />

        {(packSummary.ingredients || packSummary.allergens || packSummary.netQuantity) && (
          <div className="mt-4 bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Utensils className="w-3.5 h-3.5 text-emerald-600" />
              <span>Ingredient &amp; Pack Summary</span>
            </h3>
            {packSummary.netQuantity && (
              <p className="text-xs text-slate-700">
                <strong>Pack Size:</strong> {packSummary.netQuantity}
              </p>
            )}
            {packSummary.ingredients && (
              <p className="text-xs text-slate-700 leading-relaxed">
                <strong>Ingredients:</strong> {packSummary.ingredients}
              </p>
            )}
            {packSummary.allergens && (
              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                <strong>Allergens:</strong> {packSummary.allergens}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Recent Scans Section */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Your Scanned Packs</h3>
            <p className="text-xs text-slate-500">
              Track and review OCR extractions and field audit trails
            </p>
          </div>
          <Link
            href="/scan/new"
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 flex items-center gap-1"
          >
            <span>Scan Another</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {scans.length === 0 ? (
          <div className="p-8 text-center">
            <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-slate-400 mb-3">
              <QrCode className="w-6 h-6" />
            </div>
            <p className="text-sm font-medium text-slate-700">No product scans yet</p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
              Tap the capture button above to scan your first packaged snack, beverage, or cereal pack.
            </p>
            <Link
              href="/scan/new"
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Capture Front, Ingredients &amp; Nutrition</span>
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {scans.map((scan) => {
              const statusColors: Record<string, string> = {
                completed: "bg-emerald-50 text-emerald-700 border-emerald-200",
                needs_review: "bg-amber-50 text-amber-700 border-amber-200",
                processing: "bg-sky-50 text-sky-700 border-sky-200",
                uploaded: "bg-slate-100 text-slate-700 border-slate-200",
                failed: "bg-rose-50 text-rose-700 border-rose-200",
              };
              const isSelected = scan.id === selectedScan?.id;

              return (
                <div
                  key={scan.id}
                  onClick={() => setSelectedScanId(scan.id)}
                  className={`p-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer ${
                    isSelected ? "bg-emerald-50/40" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 shrink-0 font-bold text-xs uppercase">
                      {scan.title ? scan.title.substring(0, 2) : "PK"}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/scan/${scan.id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="font-bold text-slate-900 hover:text-emerald-700 transition-colors text-sm"
                        >
                          {scan.title || "Untitled Product Scan"}
                        </Link>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                            statusColors[scan.status] || "bg-slate-100 text-slate-700 border-slate-200"
                          }`}
                        >
                          {scan.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-slate-500 mt-1">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(scan.created_at).toLocaleDateString([], {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span>•</span>
                        <span className="capitalize">{scan.scan_type}</span>
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2 self-end sm:self-center"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => {
                        setSelectedScanId(scan.id);
                        setChatOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1.5 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Chat</span>
                    </button>

                    <button
                      onClick={() => {
                        setSelectedScanId(scan.id);
                        setCompareOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1.5 transition-colors"
                    >
                      <Globe2 className="w-3.5 h-3.5 text-sky-600" />
                      <span>Compare</span>
                    </button>

                    <Link
                      href={`/scan/${scan.id}`}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 shadow-sm transition-colors"
                    >
                      <span>View Summary</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Interactive Drawers & Modals */}
      {selectedScan && (
        <>
          <CustomerChatDrawer
            scanId={selectedScan.id}
            productName={selectedScan.title || "Scanned Indian Product"}
            fields={selectedFields}
            isOpen={chatOpen}
            onClose={() => setChatOpen(false)}
          />

          <InternationalComparison
            scanId={selectedScan.id}
            fields={selectedFields}
            productTitle={selectedScan.title || undefined}
            isOpen={compareOpen}
            onClose={() => setCompareOpen(false)}
          />
        </>
      )}
    </div>
  );
}
