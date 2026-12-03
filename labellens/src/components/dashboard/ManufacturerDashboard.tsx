"use client";
import { scanCacheKey, scanListKey } from "@/lib/localScanCache";

import { useState, useEffect } from "react";
import SupplyChainConsole from "@/components/supply-chain/SupplyChainConsole";
import Link from "next/link";
import {
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  FileText,
  Printer,
  Sparkles,
  History,
  ChevronRight,
  MapPin,
} from "lucide-react";
import type { ScanRow } from "@/components/LiveScanList";
import { filterScansForRole } from "@/core/roleView";
import {
  runLegalMetrologyChecks,
  type LegalMetrologyReport,
  type FieldInput,
} from "@/core/rules/legalMetrologyOffline";
import StateAllocationManager from "./StateAllocationManager";
import ManufacturerTerminal from "@/components/manufacturer/ManufacturerTerminal";

export default function ManufacturerDashboard({ initialScans, userId, isDemo = false }: { initialScans: ScanRow[]; userId: string; isDemo?: boolean }) {
  const [draftScans, setDraftScans] = useState<ScanRow[]>(() =>
    filterScansForRole(initialScans, "manufacturer")
  );
  const [selectedDraftId, setSelectedDraftId] = useState<string>(
    filterScansForRole(initialScans, "manufacturer")[0]?.id || ""
  );
  const [activeTab, setActiveTab] = useState<"compliance" | "geo_allocations" | "registry">("compliance");
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [loadingChecklist, setLoadingChecklist] = useState(false);
  const [report, setReport] = useState<LegalMetrologyReport | null>(null);

  // Merge locally uploaded draft_label proofs from localStorage
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem(scanListKey());
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const localDrafts = filterScansForRole(
        parsed.map((item: any) => ({
          id: item.id,
          title: item.title,
          status: item.status || "needs_review",
          scan_type: item.scanType || "product",
          owner_id: "manufacturer",
          created_at: item.createdAt,
        })),
        "manufacturer"
      );
      if (localDrafts.length > 0) {
        setDraftScans((prev) => {
          const map = new Map<string, ScanRow>();
          localDrafts.forEach((d) => map.set(d.id, d));
          prev.forEach((d) => {
            if (!map.has(d.id)) map.set(d.id, d);
          });
          const merged = filterScansForRole(Array.from(map.values()), "manufacturer");
          if (!selectedDraftId && merged[0]?.id) {
            setSelectedDraftId(merged[0].id);
          }
          return merged;
        });
      }
    } catch {}
  }, [selectedDraftId]);

  const selectedDraft = draftScans.find((d) => d.id === selectedDraftId) || draftScans[0] || null;

  // Evaluate Legal Metrology rules dynamically against the selected draft proof's real extracted fields
  useEffect(() => {
    if (!selectedDraft?.id) {
      setReport(null);
      return;
    }

    let cancelled = false;
    const evaluateDraft = async () => {
      setLoadingChecklist(true);
      let fields: FieldInput[] = [];
      let rawText: string | undefined = undefined;

      if (typeof window !== "undefined") {
        try {
          const raw = localStorage.getItem(scanCacheKey(selectedDraft.id));
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.extraction?.fields)) {
              fields = parsed.extraction.fields;
            }
            if (typeof parsed?.raw_ocr_text === "string") {
              rawText = parsed.raw_ocr_text;
            }
          }
        } catch {}
      }

      if (fields.length === 0) {
        try {
          const res = await fetch(`/api/scans/${selectedDraft.id}/fields`);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data?.fields)) {
              fields = data.fields;
            }
          }
        } catch {}
      }

      if (!cancelled) {
        setReport(fields.length > 0 ? runLegalMetrologyChecks(fields, rawText) : null);
        setLoadingChecklist(false);
      }
    };

    evaluateDraft();
    return () => {
      cancelled = true;
    };
  }, [selectedDraft?.id]);

  const findings = report?.findings || [];
  const passCount = report?.summary.passed ?? 0;
  const reviewCount = report?.summary.needsReview ?? 0;
  const failCount = report?.summary.failed ?? 0;
  const blockers = findings.filter((f) => f.status === "FAIL");

  return (
    <div className="space-y-6">

      {/* Top Banner */}
      <div className="bg-gradient-to-r from-sky-600 via-sky-700 to-indigo-700 rounded-2xl p-6 text-white shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-sky-50 border border-white/20 text-xs font-semibold mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Pre-Print Artwork Audit &amp; Legal Metrology Verification</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Manufacturer Batch &amp; Product Registry
          </h1>
          <p className="text-sky-50/90 text-sm mt-1 max-w-xl">
            Upload artwork to check label declarations before printing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/scan/new?type=draft_label"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-sky-50 text-sky-900 font-bold text-sm shadow-sm transition-all"
          >
            <UploadCloud className="w-4 h-4 text-sky-700" />
            <span>Upload New Draft Proof</span>
          </Link>

          <button
            onClick={() => setReportModalOpen(true)}
            disabled={!report}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white font-semibold text-sm border border-white/25 transition-all"
          >
            <FileText className="w-4 h-4" />
            <span>Export Preliminary Report</span>
          </button>
        </div>
      </div>

      <SupplyChainConsole role="manufacturer" demo={isDemo}/>

      {/* View Switcher Tabs (Light Mode) */}
      <div className="flex flex-wrap border-b border-slate-200 gap-4">
        <button className={`pb-3 px-1 text-sm font-bold border-b-2 ${activeTab === "registry" ? "border-emerald-600 text-emerald-700" : "border-transparent text-slate-500"}`} onClick={() => setActiveTab("registry")}>Master catalog & batch dispatch</button>
        <button
          onClick={() => setActiveTab("compliance")}
          className={`pb-3 px-1 text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition-all ${
            activeTab === "compliance"
              ? "border-sky-600 text-sky-700"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>Pre-Print Artwork Audits</span>
        </button>

        <button
          onClick={() => setActiveTab("geo_allocations")}
          className={`pb-3 px-1 text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition-all ${
            activeTab === "geo_allocations"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <MapPin className="w-4 h-4 text-emerald-600" />
          <span>State &amp; Geo-Routing SKU Allocations</span>
          <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
            Anti-Counterfeit
          </span>
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === "registry" ? <div className="ll-workspace"><ManufacturerTerminal userId={userId} initial={{products:[],batches:[],events:[]}} /></div> : activeTab === "geo_allocations" ? (
        <StateAllocationManager />
      ) : (
        <>
          {/* Uploaded Draft Label Proofs List */}
          {draftScans.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Your Draft Label Proofs</h2>
                  <p className="text-xs text-slate-500">
                    Select a draft proof to run live Pre-Print Legal Metrology checks
                  </p>
                </div>
                <span className="text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-0.5 rounded-full">
                  {draftScans.length} Draft{draftScans.length > 1 ? "s" : ""}
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {draftScans.map((draft) => {
                  const isSelected = draft.id === selectedDraft?.id;
                  return (
                    <div
                      key={draft.id}
                      onClick={() => setSelectedDraftId(draft.id)}
                      className={`p-3.5 px-4 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                        isSelected ? "bg-sky-50/60" : "hover:bg-slate-50"
                      }`}
                    >
                      <div>
                        <span className="text-sm font-bold text-slate-900 block">
                          {draft.title || "Untitled Draft Proof"}
                        </span>
                        <span className="text-xs text-slate-500">
                          Status: <strong className="uppercase">{draft.status}</strong> •{" "}
                          {new Date(draft.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      <Link
                        href={`/scan/${draft.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors"
                      >
                        <span>Open Draft Checklist</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Draft Selector & Summary Stats */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between">
              <label
                htmlFor="draft-selector"
                className="text-xs font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1.5"
              >
                <History className="w-3.5 h-3.5 text-sky-600" />
                <span>Selected Draft Proof</span>
              </label>
              <select
                id="draft-selector"
                value={selectedDraft?.id || ""}
                onChange={(e) => setSelectedDraftId(e.target.value)}
                disabled={draftScans.length === 0}
                className="mt-2 text-sm font-bold text-slate-900 border border-slate-300 rounded-lg p-2 bg-slate-50 focus:ring-2 focus:ring-sky-600 focus:outline-none"
              >
                {draftScans.length === 0 ? (
                  <option value="">No draft proofs uploaded</option>
                ) : (
                  draftScans.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title || `Draft ${d.id.slice(0, 8)}`}
                    </option>
                  ))
                )}
              </select>
              <span className="text-[11px] text-slate-500 mt-2">
                Engine: Legal Metrology (PC) Rules 2011
              </span>
            </div>

            <div className="bg-emerald-50/70 p-4 rounded-xl border border-emerald-200 shadow-sm">
              <span className="text-xs font-semibold text-emerald-800 uppercase tracking-wider flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Compliant Checks
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-extrabold text-emerald-900">{passCount}</span>
                <span className="text-xs text-emerald-700">of {findings.length} rules</span>
              </div>
              <span className="text-[11px] text-emerald-700 mt-1 block">
                Verified statutory declarations
              </span>
            </div>

            <div className="bg-amber-50/70 p-4 rounded-xl border border-amber-200 shadow-sm">
              <span className="text-xs font-semibold text-amber-800 uppercase tracking-wider flex items-center gap-1">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Needs Review
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-extrabold text-amber-900">{reviewCount}</span>
                <span className="text-xs text-amber-700">advisory warnings</span>
              </div>
              <span className="text-[11px] text-amber-700 mt-1 block">
                Inspect layout before cylinder engraving
              </span>
            </div>

            <div className="bg-rose-50/70 p-4 rounded-xl border border-rose-200 shadow-sm">
              <span className="text-xs font-semibold text-rose-800 uppercase tracking-wider flex items-center gap-1">
                <XCircle className="w-4 h-4 text-rose-600" />
                Non-Compliant
              </span>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-extrabold text-rose-900">{failCount}</span>
                <span className="text-xs text-rose-700">critical blockers</span>
              </div>
              <span className="text-[11px] text-rose-700 mt-1 block">
                Must resolve before commercial printing
              </span>
            </div>
          </div>

          {/* Live Pre-Print Checklist Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">Pre-Print Packaging Checklist</h2>
                <p className="text-xs text-slate-500">
                  Evaluated deterministically from extracted draft label fields against Legal Metrology (PC) Rules 2011
                </p>
              </div>
              {selectedDraft && (
                <span className="text-xs font-semibold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-full">
                  Draft: {selectedDraft.title || selectedDraft.id.slice(0, 8)}
                </span>
              )}
            </div>

            {loadingChecklist ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Evaluating Legal Metrology rules against draft proof fields…
              </div>
            ) : !report || findings.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-700">
                  {draftScans.length === 0
                    ? "No pre-print draft proofs uploaded yet"
                    : "No extracted fields found for the selected draft proof"}
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Upload a pre-press artwork image to run automated Legal Metrology &amp; FSSAI pre-print checks.
                </p>
                <Link
                  href="/scan/new?type=draft_label"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>Upload Draft Proof</span>
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {findings.map((item) => {
                  const badgeClasses: Record<string, string> = {
                    PASS: "bg-emerald-50 text-emerald-700 border-emerald-200",
                    NEEDS_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
                    FAIL: "bg-rose-50 text-rose-700 border-rose-200",
                    NOT_APPLICABLE: "bg-slate-100 text-slate-600 border-slate-200",
                  };

                  return (
                    <div key={item.ruleId} className="p-4 sm:p-5 hover:bg-slate-50 transition-colors">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-mono font-bold text-slate-500">
                              {item.ruleId}
                            </span>
                            <h3 className="text-sm font-bold text-slate-900">{item.ruleTitle}</h3>
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                                badgeClasses[item.status] || "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {item.status.replace("_", " ")}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 font-medium">
                            Source: {item.legalSource}
                          </p>
                          <div className="mt-2 text-xs text-slate-700 bg-slate-50 rounded-lg p-2.5 border border-slate-200">
                            <strong className="text-slate-900">Observed Value:</strong>{" "}
                            {item.checkedValue || "Not detected on proof"}
                            <p className="text-slate-600 mt-1 leading-relaxed">{item.reason}</p>
                          </div>
                        </div>

                        {selectedDraft && (
                          <div className="self-end sm:self-center shrink-0">
                            <Link
                              href={`/scan/${selectedDraft.id}`}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-600 hover:text-sky-800"
                            >
                              <span>Inspect Artwork Proof</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </Link>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Export Preliminary Report Modal (Light Mode) */}
          {reportModalOpen && report && selectedDraft && (
            <div className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden">
                <div className="bg-white text-slate-900 p-4 flex items-center justify-between border-b border-slate-200">
                  <div className="flex items-center gap-2">
                    <FileText className="w-5 h-5 text-sky-600" />
                    <h3 className="font-bold text-sm">
                      Preliminary Assisted Packaging Compliance Report
                    </h3>
                  </div>
                  <button
                    onClick={() => setReportModalOpen(false)}
                    className="text-slate-400 hover:text-slate-800 p-1 rounded-lg hover:bg-slate-100 text-sm"
                  >
                    ✕
                  </button>
                </div>

                <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                    <strong>Statutory Notice:</strong> {report.disclaimer}
                  </div>

                  <div className="border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
                    <div className="flex justify-between border-b border-slate-100 pb-2">
                      <span className="text-slate-500">Draft Title:</span>
                      <span className="font-bold text-slate-900">
                        {selectedDraft.title || selectedDraft.id}
                      </span>
                    </div>
                    <div className="flex justify-between border-b border-slate-100 pb-2">
                      <span className="text-slate-500">Scan ID:</span>
                      <span className="font-mono text-slate-700">{selectedDraft.id}</span>
                    </div>
                    <div className="flex justify-between border-b border-slate-100 pb-2">
                      <span className="text-slate-500">Evaluation Timestamp:</span>
                      <span className="text-slate-700">
                        {new Date(report.checkedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Summary Verdict:</span>
                      <span className="font-bold text-slate-900">
                        {passCount} PASS / {reviewCount} REVIEW / {failCount} FAIL
                      </span>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 space-y-1">
                    <p className="font-semibold text-slate-900">
                      {blockers.length > 0
                        ? "Blockers to resolve before production:"
                        : "Critical Blockers:"}
                    </p>
                    {blockers.length > 0 ? (
                      <ul className="list-disc list-inside space-y-1 text-rose-700">
                        {blockers.map((b) => (
                          <li key={b.ruleId}>
                            <strong>{b.ruleTitle}:</strong> {b.reason}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-emerald-700 font-medium">
                        No critical FAIL blockers detected in evaluated fields.
                      </p>
                    )}
                  </div>
                </div>

                <div className="bg-slate-50 border-t border-slate-200 p-4 flex justify-end gap-2">
                  <button
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print Document</span>
                  </button>
                  <button
                    onClick={() => setReportModalOpen(false)}
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
