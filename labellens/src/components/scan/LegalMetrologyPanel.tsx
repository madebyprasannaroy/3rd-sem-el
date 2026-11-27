"use client";

/**
 * LegalMetrologyPanel.tsx — Displays Legal Metrology (PC) Rules 2011 findings
 * alongside the scan results, with clear pass/fail/review indicators.
 */

import { useState } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  ShieldQuestion,
  ChevronDown,
  ChevronUp,
  Scale,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  HelpCircle,
  MinusCircle,
} from "lucide-react";
import type { LegalMetrologyReport, RuleFinding, RuleStatus } from "@/core/rules/legalMetrologyOffline";

interface LegalMetrologyPanelProps {
  report: LegalMetrologyReport | null;
  loading?: boolean;
}

const STATUS_CONFIG: Record<
  RuleStatus,
  {
    label: string;
    bg: string;
    text: string;
    border: string;
    icon: React.ReactNode;
    headerBg: string;
  }
> = {
  PASS: {
    label: "Pass",
    bg: "bg-emerald-50",
    text: "text-emerald-800",
    border: "border-emerald-200",
    icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
    headerBg: "bg-emerald-100/60",
  },
  FAIL: {
    label: "Fail",
    bg: "bg-rose-50",
    text: "text-rose-900",
    border: "border-rose-200",
    icon: <XCircle className="w-4 h-4 text-rose-600" />,
    headerBg: "bg-rose-100/60",
  },
  NEEDS_REVIEW: {
    label: "Needs Review",
    bg: "bg-amber-50",
    text: "text-amber-900",
    border: "border-amber-200",
    icon: <AlertTriangle className="w-4 h-4 text-amber-600" />,
    headerBg: "bg-amber-100/60",
  },
  NOT_APPLICABLE: {
    label: "N/A",
    bg: "bg-slate-50",
    text: "text-slate-600",
    border: "border-slate-200",
    icon: <MinusCircle className="w-4 h-4 text-slate-400" />,
    headerBg: "bg-slate-100/60",
  },
};

function FindingCard({ finding }: { finding: RuleFinding }) {
  const [expanded, setExpanded] = useState(finding.status === "FAIL" || finding.status === "NEEDS_REVIEW");
  const config = STATUS_CONFIG[finding.status];

  return (
    <div className={`rounded-xl border ${config.border} ${config.bg} overflow-hidden transition-all`}>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className={`w-full flex items-center justify-between gap-3 p-3 text-left ${config.headerBg} hover:opacity-90 transition-opacity`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {config.icon}
          <div className="min-w-0">
            <span className={`text-xs font-bold ${config.text} block truncate`}>
              {finding.ruleTitle}
            </span>
            <span className="text-[10px] text-slate-500 font-mono block truncate">
              {finding.ruleId}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${config.border} ${config.text} ${config.bg}`}
          >
            {config.label}
          </span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="p-3 pt-2 space-y-2 border-t border-inherit">
          <p className={`text-xs leading-relaxed ${config.text}`}>{finding.reason}</p>
          {finding.checkedValue && (
            <div className="flex items-start gap-1.5">
              <span className="text-[10px] font-bold text-slate-500 uppercase shrink-0 mt-0.5">
                Detected:
              </span>
              <span className="text-xs font-mono text-slate-800 bg-white/80 px-2 py-0.5 rounded border border-slate-200 break-all">
                {finding.checkedValue}
              </span>
            </div>
          )}
          <div className="text-[10px] text-slate-500 italic">{finding.legalSource}</div>
        </div>
      )}
    </div>
  );
}

export default function LegalMetrologyPanel({ report, loading }: LegalMetrologyPanelProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 animate-pulse">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-200" />
          <div className="space-y-2 flex-1">
            <div className="h-4 w-48 bg-slate-200 rounded" />
            <div className="h-3 w-72 bg-slate-100 rounded" />
          </div>
        </div>
      </div>
    );
  }

  if (!report) return null;

  const { summary, findings, disclaimer } = report;

  // Determine overall shield state
  const overallIcon =
    summary.failed > 0 ? (
      <ShieldX className="w-6 h-6 text-rose-600" />
    ) : summary.needsReview > 0 ? (
      <ShieldAlert className="w-6 h-6 text-amber-600" />
    ) : (
      <ShieldCheck className="w-6 h-6 text-emerald-600" />
    );

  const overallBg =
    summary.failed > 0
      ? "border-rose-200 bg-gradient-to-r from-rose-50 to-white"
      : summary.needsReview > 0
        ? "border-amber-200 bg-gradient-to-r from-amber-50 to-white"
        : "border-emerald-200 bg-gradient-to-r from-emerald-50 to-white";

  return (
    <div className={`rounded-2xl border shadow-sm overflow-hidden ${overallBg}`}>
      {/* Header */}
      <button
        type="button"
        onClick={() => setCollapsed(!collapsed)}
        className="w-full p-5 flex items-center justify-between gap-4 text-left hover:opacity-95 transition-opacity"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center shadow-sm">
            {overallIcon}
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Scale className="w-4 h-4 text-slate-600" />
              Legal Metrology (PC) Rules 2011 — Offline Verification
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary.passed}/{summary.total} checks passed •{" "}
              {summary.failed > 0 && (
                <span className="text-rose-700 font-bold">{summary.failed} failed • </span>
              )}
              {summary.needsReview > 0 && (
                <span className="text-amber-700 font-bold">{summary.needsReview} need review</span>
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {/* Summary badges */}
          <div className="hidden sm:flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
              <CheckCircle2 className="w-3 h-3" /> {summary.passed}
            </span>
            {summary.failed > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                <XCircle className="w-3 h-3" /> {summary.failed}
              </span>
            )}
            {summary.needsReview > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                <AlertTriangle className="w-3 h-3" /> {summary.needsReview}
              </span>
            )}
          </div>
          {collapsed ? (
            <ChevronDown className="w-4 h-4 text-slate-400" />
          ) : (
            <ChevronUp className="w-4 h-4 text-slate-400" />
          )}
        </div>
      </button>

      {/* Findings list */}
      {!collapsed && (
        <div className="px-5 pb-5 space-y-2">
          {/* Show fails first, then reviews, then passes */}
          {[...findings]
            .sort((a, b) => {
              const order: Record<RuleStatus, number> = {
                FAIL: 0,
                NEEDS_REVIEW: 1,
                PASS: 2,
                NOT_APPLICABLE: 3,
              };
              return order[a.status] - order[b.status];
            })
            .map((f) => (
              <FindingCard key={f.ruleId} finding={f} />
            ))}

          {/* Disclaimer */}
          <div className="mt-4 p-3 rounded-lg bg-slate-100/80 border border-slate-200">
            <div className="flex items-start gap-2">
              <HelpCircle className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
              <p className="text-[10px] text-slate-500 leading-relaxed italic">{disclaimer}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

