"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Camera, QrCode, MessageSquare, Globe2, Sparkles, ChevronRight, Clock, Utensils } from "lucide-react";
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
  sugarGrams: number | null;
  sodiumMg: number | null;
  saturatedFatGrams: number | null;
  transFatGrams: number | null;
  ingredients: string | null;
  allergens: string | null;
  netQuantity: string | null;
}

export default function CustomerDashboard({ initialScans, userId }: CustomerDashboardProps) {
  const [scans, setScans] = useState<ScanRow[]>(() => filterScansForRole(initialScans, "customer"));
  const [chatOpen, setChatOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [selectedScanId, setSelectedScanId] = useState<string>(
    filterScansForRole(initialScans, "customer")[0]?.id || "sample-scan-1"
  );
  const [packSummary, setPackSummary] = useState<PackSummarySnapshot>({
    sugarGrams: 22,
    sodiumMg: 280,
    saturatedFatGrams: 11.2,
    transFatGrams: 0,
    ingredients: null,
    allergens: null,
    netQuantity: null,
  });

  const selectedScan = scans.find((s) => s.id === selectedScanId) || scans[0];

  // Merge locally scanned consumer packs only (strictly exclude draft_label proofs)
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const stored = localStorage.getItem("labellens_scan_list");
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
            return filterScansForRole(Array.from(map.values()), "customer");
          });
        }
      }
    } catch (e) {
      console.warn("Failed to load local scan list:", e);
    }
  }, [userId]);

  // Load nutrition & ingredient summary for the currently selected consumer scan
  useEffect(() => {
    if (typeof window === "undefined" || !selectedScanId) return;
    try {
      const raw = localStorage.getItem(`labellens_scan_${selectedScanId}`);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const fields: { key: string; value: string | null; unit?: string | null }[] =
        parsed?.extraction?.fields || [];
      if (fields.length === 0) return;

      const num = (keyPart: string) => {
        const v = fields.find((f) => f.key.toLowerCase().includes(keyPart))?.value;
        if (!v) return null;
        const n = parseFloat(v);
        return Number.isFinite(n) ? n : null;
      };
      const str = (exactKey: string) =>
        fields.find((f) => f.key.toLowerCase() === exactKey)?.value || null;
      const netQtyField = fields.find((f) => f.key.toLowerCase() === "net_quantity");

      setPackSummary({
        sugarGrams: num("sugar") ?? 22,
        sodiumMg: num("sodium") ?? 280,
        saturatedFatGrams: num("saturated_fat") ?? 11.2,
        transFatGrams: num("trans_fat") ?? 0,
        ingredients: str("ingredients"),
        allergens: str("allergens"),
        netQuantity: netQtyField?.value
          ? `${netQtyField.value}${netQtyField.unit ? ` ${netQtyField.unit}` : ""}`
          : null,
      });
    } catch {}
  }, [selectedScanId]);

  const panels = [
    { name: "Front Panel", desc: "Brand, name & net weight", color: "bg-emerald-50 text-emerald-800 border-emerald-200" },
    { name: "Ingredients", desc: "Formulation & palm oil check", color: "bg-blue-50 text-blue-800 border-blue-200" },
    { name: "Nutrition", desc: "Sugar, salt & trans-fat table", color: "bg-amber-50 text-amber-800 border-amber-200" },
    { name: "Declarations", desc: "MRP, dates & FSSAI lic. no", color: "bg-purple-50 text-purple-800 border-purple-200" },
  ];

  return (
    <div className="space-y-6">
      {/* Hero Quick-Capture Banner */}
      <div className="bg-gradient-to-br from-brand-800 via-brand-700 to-emerald-900 rounded-2xl p-6 text-white shadow-lg relative overflow-hidden">
        <div className="absolute -right-12 -bottom-12 w-64 h-64 bg-white/5 rounded-full blur-2xl pointer-events-none" />
        <div className="max-w-2xl relative z-10">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 backdrop-blur-md text-emerald-200 text-xs font-medium mb-3 border border-white/10">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>Consumer Portal • Nutrition & Pack Summary</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Understand Any Indian Food Pack in Seconds
          </h1>
          <p className="text-emerald-100/90 text-sm mt-2 leading-relaxed">
            Snap photos of your product pack to translate sugar into teaspoons, separate elemental sodium from table salt, review ingredients & allergens, and compare with UK/EU benchmarks.
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              href="/scan/new"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white text-brand-900 hover:bg-emerald-50 font-bold text-sm shadow-md transition-all active:scale-[0.98]"
            >
              <Camera className="w-4 h-4 text-brand-700" />
              <span>Start New Pack Scan</span>
            </Link>

            <button
              onClick={() => {
                setSelectedScanId(scans[0]?.id || "sample-scan-1");
                setChatOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-950/40 hover:bg-emerald-950/60 border border-white/20 text-white font-semibold text-sm backdrop-blur-md transition-all"
            >
              <MessageSquare className="w-4 h-4 text-emerald-300" />
              <span>Ask Label Assistant</span>
            </button>

            <button
              onClick={() => {
                setSelectedScanId(scans[0]?.id || "sample-scan-1");
                setCompareOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-950/40 hover:bg-emerald-950/60 border border-white/20 text-white font-semibold text-sm backdrop-blur-md transition-all"
            >
              <Globe2 className="w-4 h-4 text-blue-300" />
              <span>Compare with UK/EU</span>
            </button>
          </div>
        </div>

        {/* 4 Panel Guidance Grid */}
        <div className="mt-6 pt-5 border-t border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {panels.map((p, i) => (
            <div key={i} className="bg-black/20 rounded-lg p-2.5 border border-white/10">
              <span className="text-[10px] text-emerald-300 font-bold uppercase tracking-wider block">Panel {i + 1}</span>
              <span className="text-xs font-semibold text-white block mt-0.5">{p.name}</span>
              <span className="text-[11px] text-emerald-200/70 block mt-0.5">{p.desc}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Deterministic Plain-Language Nutrition Breakdown */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-bold uppercase tracking-wider text-eucalyptus/80">
            Consumer Nutrition & Pack Summary
          </h2>
          {selectedScan && (
            <span className="text-xs text-eucalyptus/70">
              Showing insights for: <strong className="text-ivory">{selectedScan.title || "Latest Scan"}</strong>
            </span>
          )}
        </div>
        <PlainLanguageNutrition
          sugarGrams={packSummary.sugarGrams}
          sodiumMg={packSummary.sodiumMg}
          saturatedFatGrams={packSummary.saturatedFatGrams}
          transFatGrams={packSummary.transFatGrams}
          servingGrams={100}
        />

        {(packSummary.ingredients || packSummary.allergens || packSummary.netQuantity) && (
          <div className="mt-4 bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <Utensils className="w-3.5 h-3.5 text-brand-700" />
              <span>Ingredient & Pack Summary</span>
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
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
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
            <p className="text-xs text-slate-500">Track and review OCR extractions and field audit trails</p>
          </div>
          <Link
            href="/scan/new"
            className="text-xs font-semibold text-brand-700 hover:text-brand-800 flex items-center gap-1"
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
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-700 text-white text-xs font-semibold shadow-sm"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Capture Front, Ingredients & Nutrition</span>
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {scans.map((scan) => {
              const statusColors: Record<string, string> = {
                completed: "bg-emerald-100 text-emerald-800 border-emerald-300",
                needs_review: "bg-amber-100 text-amber-800 border-amber-300",
                processing: "bg-blue-100 text-blue-800 border-blue-300",
                uploaded: "bg-slate-100 text-slate-800 border-slate-300",
                failed: "bg-rose-100 text-rose-800 border-rose-300",
              };

              return (
                <div
                  key={scan.id}
                  className="p-4 hover:bg-slate-50/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 shrink-0 font-bold text-xs uppercase">
                      {scan.title ? scan.title.substring(0, 2) : "PK"}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/scan/${scan.id}`}
                          className="font-bold text-slate-900 hover:text-brand-700 transition-colors text-sm"
                        >
                          {scan.title || "Untitled Product Scan"}
                        </Link>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                            statusColors[scan.status] || "bg-slate-100 text-slate-800"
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

                  <div className="flex items-center gap-2 self-end sm:self-center">
                    <button
                      onClick={() => {
                        setSelectedScanId(scan.id);
                        setChatOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1.5 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-brand-600" />
                      <span>Chat</span>
                    </button>

                    <button
                      onClick={() => {
                        setSelectedScanId(scan.id);
                        setCompareOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1.5 transition-colors"
                    >
                      <Globe2 className="w-3.5 h-3.5 text-blue-600" />
                      <span>Compare</span>
                    </button>

                    <Link
                      href={`/scan/${scan.id}`}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-brand-700 hover:bg-brand-800 text-white flex items-center gap-1 shadow-sm transition-colors"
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
      <CustomerChatDrawer
        scanId={selectedScanId}
        productName={selectedScan?.title || "Scanned Indian Product"}
        isOpen={chatOpen}
        onClose={() => setChatOpen(false)}
      />

      <InternationalComparison
        scanId={selectedScanId}
        isOpen={compareOpen}
        onClose={() => setCompareOpen(false)}
      />
    </div>
  );
}
