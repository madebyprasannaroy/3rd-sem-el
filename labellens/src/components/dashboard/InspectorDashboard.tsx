"use client";

import { useState, useEffect } from "react";
import SupplyChainConsole from "@/components/supply-chain/SupplyChainConsole";
import Link from "next/link";
import {
  Scale,
  History,
  KeyRound,
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Lock,
  Activity,
  WifiOff,
} from "lucide-react";
import type { ScanRow } from "@/components/LiveScanList";
import LiveScanList from "@/components/LiveScanList";
import OfflineSyncBanner from "@/components/ui/OfflineSyncBanner";
import RealtimeStatus from "@/components/ui/RealtimeStatus";
import InspectorCommandCenter from "@/components/inspector/InspectorCommandCenter";
import LiveFieldComplaints from "@/components/inspector/LiveFieldComplaints";
import { EMPTY_INSPECTOR } from "@/core/inspector";
import {
  listOfflineInspections,
  type OfflineInspectionRecord,
} from "@/lib/offline/offlineInspectionStore";

interface AuditEvent {
  id: number;
  actor_id: string;
  action: string;
  target_type: string;
  target_id: string;
  detail: any;
  created_at: string;
}

interface RuleItem {
  id: string;
  name: string;
  legal_source: string;
  category: string;
  status: string;
  version: string;
  effective_from: string;
  severity: string;
  description: string;
  last_modified_by: string;
}

export default function InspectorDashboard({ initialScans, userId, isDemo = false }: { initialScans: ScanRow[]; userId: string; isDemo?: boolean }) {
  const [activeTab, setActiveTab] = useState<"live-feed" | "rules" | "audit" | "command">("live-feed");
  const [offlineScans, setOfflineScans] = useState<OfflineInspectionRecord[]>([]);
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [stepUpModalOpen, setStepUpModalOpen] = useState(false);
  const [targetRule, setTargetRule] = useState<RuleItem | null>(null);
  const [amendmentText, setAmendmentText] = useState("");
  const [password, setPassword] = useState("");
  const [stepUpError, setStepUpError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [stepUpSuccess, setStepUpSuccess] = useState<string | null>(null);
  const [stepUpConfigured, setStepUpConfigured] = useState(true);

  useEffect(() => {
    listOfflineInspections()
      .then((records) => setOfflineScans(records.filter(r => r.ownerId === userId)))
      .catch(() => {});

    fetch("/api/rulesets")
      .then((res) => res.json())
      .then((data) => {
        if (data.rules) setRules(data.rules);
        if (typeof data.stepUpConfigured === "boolean") {
          setStepUpConfigured(data.stepUpConfigured);
        }
      })
      .catch((err) => console.error("Error loading rules:", err));

    fetch("/api/audit")
      .then((res) => res.json())
      .then((data) => {
        if (data.events) setAuditEvents(data.events);
      })
      .catch((err) => console.error("Error loading audit events:", err));
  }, []);

  async function handleStepUpSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!targetRule) return;

    setSubmitting(true);
    setStepUpError(null);
    setStepUpSuccess(null);

    try {
      const res = await fetch("/api/rulesets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId: targetRule.id,
          expectedVersion: targetRule.version,
          stepUpPassword: password,
          updateData: {
            description: amendmentText.trim() || targetRule.description,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Step-up authorization failed");
      }

      setStepUpSuccess(
        `Step-up verified! Rule ${targetRule.id} updated to version ${data.updatedRule?.version || "draft"}.`
      );
      setPassword("");

      const refreshed = await fetch("/api/rulesets").then((r) => r.json());
      if (refreshed.rules) setRules(refreshed.rules);

      setTimeout(() => {
        setStepUpModalOpen(false);
        setStepUpSuccess(null);
      }, 1500);
    } catch (err) {
      setStepUpError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">

      {/* Inspector Authority Banner (Light Mode) */}
      <div className="bg-gradient-to-r from-amber-500 via-amber-600 to-orange-600 rounded-2xl p-6 text-white shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-amber-50 border border-white/25 text-xs font-semibold mb-2">
            <Scale className="w-3.5 h-3.5" />
            <span>Statutory Enforcement &amp; Legal Metrology Oversight</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Inspector Compliance &amp; Enforcement Console
          </h1>
          <p className="text-amber-50/90 text-sm mt-1 max-w-xl">
            
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="bg-white/15 backdrop-blur-sm border border-white/25 rounded-xl px-4 py-2.5 text-right">
            <span className="text-[11px] text-amber-50 block font-mono">Surveillance Status</span>
            <span className="text-xs font-bold text-white flex items-center justify-end gap-1.5">
              <RealtimeStatus />
            </span>
          </div>
        </div>
      </div>

      <SupplyChainConsole role="inspector" demo={isDemo}/>

      {/* Navigation Tabs (Light Mode) */}
      <div className="flex flex-wrap border-b border-slate-200 gap-3">
        <button className={`px-3 py-2.5 text-sm font-bold border-b-2 ${activeTab === "command" ? "border-amber-600 text-amber-700" : "border-transparent text-slate-500"}`} onClick={() => setActiveTab("command")}>Complaints & investigations</button>
        <button
          onClick={() => setActiveTab("live-feed")}
          className={`px-3 py-2.5 text-sm font-bold border-b-2 flex items-center gap-2 transition-all ${
            activeTab === "live-feed"
              ? "border-amber-600 text-amber-700"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <Activity className="w-4 h-4" />
          <span>Field &amp; Offline Scan Feed</span>
          <span className="text-xs bg-slate-100 px-2 py-0.5 rounded-full text-slate-700">
            {initialScans.length + offlineScans.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab("rules")}
          className={`px-3 py-2.5 text-sm font-bold border-b-2 flex items-center gap-2 transition-all ${
            activeTab === "rules"
              ? "border-amber-600 text-amber-700"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <Scale className="w-4 h-4" />
          <span>Rule Governance &amp; Legal Sources</span>
          <span className="text-xs bg-slate-100 px-2 py-0.5 rounded-full text-slate-700">
            {rules.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab("audit")}
          className={`px-3 py-2.5 text-sm font-bold border-b-2 flex items-center gap-2 transition-all ${
            activeTab === "audit"
              ? "border-amber-600 text-amber-700"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <History className="w-4 h-4" />
          <span>Immutable Audit Log</span>
          <span className="text-xs bg-slate-100 px-2 py-0.5 rounded-full text-slate-700">
            {auditEvents.length}
          </span>
        </button>
      </div>

      {activeTab === "command" && <div className="ll-workspace"><InspectorCommandCenter initial={EMPTY_INSPECTOR} /></div>}
      {/* Tab 1: Live & Offline Field Feed */}
      {activeTab === "live-feed" && (
        <div className="space-y-4">
          <OfflineSyncBanner userId={userId} />
          <LiveFieldComplaints />

          {offlineScans.length > 0 && (
            <div className="bg-white rounded-xl border border-amber-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-amber-200 bg-amber-50/70 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <WifiOff className="w-4 h-4 text-amber-700" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Offline Field Inspections (IndexedDB &amp; Legal Metrology)
                    </h2>
                    <p className="text-xs text-slate-600">
                      Local Tesseract OCR &amp; deterministic Legal Metrology (PC) Rules, 2011 checks
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                  {offlineScans.length} Local
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {offlineScans.map((rec) => {
                  const s = rec.legalMetrologyReport?.summary;
                  return (
                    <div
                      key={rec.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <div>
                        <Link
                          href={`/scan/${rec.id}`}
                          className="font-bold text-slate-900 hover:text-emerald-700 text-sm flex items-center gap-1.5"
                        >
                          <span>{rec.title}</span>
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        </Link>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                          <span className="font-mono">{rec.id}</span>
                          <span>•</span>
                          <span>{rec.synced ? "Synced" : "Pending Sync"}</span>
                          {s && (
                            <>
                              <span>•</span>
                              <span className="text-emerald-700 font-semibold">{s.passed} PASS</span>
                              {s.failed > 0 && (
                                <span className="text-rose-700 font-semibold">{s.failed} FAIL</span>
                              )}
                              {s.needsReview > 0 && (
                                <span className="text-amber-700 font-semibold">
                                  {s.needsReview} REVIEW
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                      <Link
                        href={`/scan/${rec.id}`}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold self-start sm:self-center"
                      >
                        Verify Rules &amp; OCR
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Live Field Feed (All System Scans)
                </h2>
                <p className="text-xs text-slate-500">
                  Authorized under <code className="text-amber-800 font-mono">scans_inspector_read</code> PostgreSQL RLS policy
                </p>
              </div>
              <span className="text-xs font-semibold px-2.5 py-1 bg-amber-50 text-amber-800 rounded-full border border-amber-200">
                Inspector Read-All Scope
              </span>
            </div>
            <div className="p-4">
              <LiveScanList initial={initialScans} showOwner={true} />
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Rule Governance Dashboard */}
      {activeTab === "rules" && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Active Compliance Rule Registry</h2>
                <p className="text-xs text-slate-500">
                  Persisted in Postgres. Only inspectors may edit after step-up password confirmation.
                </p>
              </div>
              <div className="text-xs text-slate-500">
                Active Gazette Baseline:{" "}
                <strong className="text-slate-900">v2024.2 (Effective 01-Jun-2024)</strong>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {rules.map((rule) => (
                <div key={rule.id} className="p-4 sm:p-5 hover:bg-slate-50 transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 max-w-2xl">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono font-bold bg-slate-100 px-2 py-0.5 rounded text-slate-700">
                          {rule.id}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">{rule.name}</h3>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                          {rule.status}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500">
                          v{rule.version}
                        </span>
                      </div>
                      <p className="text-xs text-amber-800 font-semibold">{rule.legal_source}</p>
                      <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                        {rule.description}
                      </p>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-2">
                        <span>Last modified by: {rule.last_modified_by}</span>
                        <span>•</span>
                        <span>Effective: {rule.effective_from}</span>
                      </div>
                    </div>

                    <button
                      onClick={() => {
                        setTargetRule(rule);
                        setAmendmentText(rule.description);
                        setStepUpError(null);
                        setStepUpSuccess(null);
                        setStepUpModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold self-start shadow-sm transition-colors"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Edit Rule (Step-Up)</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Immutable Audit Log Viewer */}
      {activeTab === "audit" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">Immutable Audit Event Stream</h2>
              <p className="text-xs text-slate-500">
                Append-only PostgreSQL table (<code className="text-slate-800">audit_events</code>). Zero update/delete privileges.
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-slate-700 bg-slate-100 px-2.5 py-1 rounded">
              WORM (Write Once, Read Many)
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="p-3">ID</th>
                  <th className="p-3">Action Type</th>
                  <th className="p-3">Target</th>
                  <th className="p-3">Actor</th>
                  <th className="p-3">Audit Details</th>
                  <th className="p-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditEvents.map((evt) => (
                  <tr key={evt.id} className="hover:bg-slate-50 font-mono">
                    <td className="p-3 text-slate-500">#{evt.id}</td>
                    <td className="p-3 font-bold text-slate-900">
                      <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                        {evt.action}
                      </span>
                    </td>
                    <td className="p-3 text-slate-700">{evt.target_type}</td>
                    <td className="p-3 text-slate-500 truncate max-w-[130px]">{evt.actor_id}</td>
                    <td className="p-3 text-slate-800 font-sans text-xs">
                      {JSON.stringify(evt.detail)}
                    </td>
                    <td className="p-3 text-slate-500" suppressHydrationWarning>
                      {new Date(evt.created_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Step-Up Password Challenge Modal (Light Mode, no plaintext password hints) */}
      {stepUpModalOpen && targetRule && (
        <div className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-white text-slate-900 p-4 flex items-center justify-between border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-600">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Inspector Step-Up Authentication
                  </h3>
                  <p className="text-xs text-slate-500">Mandatory Security Challenge</p>
                </div>
              </div>
              <button
                onClick={() => setStepUpModalOpen(false)}
                className="text-slate-400 hover:text-slate-800 p-1 rounded-lg hover:bg-slate-100 text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleStepUpSubmit} className="p-5 space-y-4">
              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900">
                <strong className="block text-amber-950">Privileged Rule Modification:</strong>
                You are proposing an amendment to statutory rule <strong>{targetRule.id}</strong> (
                {targetRule.name}).
              </div>

              {!stepUpConfigured && (
                <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-900">
                  <strong className="block text-rose-950">Server Setup Required:</strong>
                  <code className="font-mono">INSPECTOR_STEPUP_PASSWORD</code> is not set in{" "}
                  <code className="font-mono">.env.local</code>. Add it and restart the server before amending rules.
                </div>
              )}

              <div>
                <label
                  htmlFor="rule-amendment"
                  className="block text-xs font-bold text-slate-700 mb-1"
                >
                  Updated Rule Description
                </label>
                <textarea
                  id="rule-amendment"
                  rows={3}
                  value={amendmentText}
                  onChange={(e) => setAmendmentText(e.target.value)}
                  required
                  className="w-full text-xs border border-slate-300 rounded-xl p-2.5 bg-slate-50 focus:ring-2 focus:ring-amber-500 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="stepup-password"
                  className="block text-xs font-bold text-slate-700 mb-1"
                >
                  Inspector Step-Up Password
                </label>
                <input
                  id="stepup-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter configured INSPECTOR_STEPUP_PASSWORD"
                  required
                  className="w-full text-sm border border-slate-300 rounded-xl p-2.5 bg-slate-50 focus:ring-2 focus:ring-amber-500 focus:bg-white focus:outline-none"
                />
              </div>

              {stepUpError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{stepUpError}</span>
                </div>
              )}

              {stepUpSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>{stepUpSuccess}</span>
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStepUpModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !password.trim()}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{submitting ? "Verifying…" : "Authenticate & Amend"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
