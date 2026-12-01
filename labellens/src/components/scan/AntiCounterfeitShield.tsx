"use client";

import { useState } from "react";
import {
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  MapPin,
  Barcode,
  Hash,
  FileCheck2,
  Sparkles,
  Info,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Navigation,
  QrCode,
  ExternalLink,
} from "lucide-react";
import type { CounterfeitAssessment, AnomalyFlag } from "@/core/antiCounterfeit";

interface QrPayloadPreview {
  data: string;
  isUrl: boolean;
  domain?: string;
}

interface AntiCounterfeitShieldProps {
  assessment?: CounterfeitAssessment | null;
  scanId: string;
  qrPayloads?: QrPayloadPreview[];
  onRefresh?: (context?: { city?: string; barcode?: string; batchNumber?: string }) => Promise<void>;
}

const DEFAULT_CHECK = { status: "not_checked" as const, details: "Not evaluated yet." };

export default function AntiCounterfeitShield({
  assessment,
  qrPayloads = [],
  onRefresh,
}: AntiCounterfeitShieldProps) {
  const [expanded, setExpanded] = useState(true);
  const [showSimulateGeo, setShowSimulateGeo] = useState(false);
  const [testCity, setTestCity] = useState("");
  const [showBarcodeDrawer, setShowBarcodeDrawer] = useState(false);
  const [testBarcode, setTestBarcode] = useState("");
  const [showBatchDrawer, setShowBatchDrawer] = useState(false);
  const [testBatch, setTestBatch] = useState("");
  const [isSimulating, setIsSimulating] = useState(false);

  if (!assessment) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-500">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Anti-Counterfeit Protection</h3>
            <p className="text-xs text-slate-600">
              Cross-referencing live label extraction against manufacturer master templates...
            </p>
          </div>
        </div>
        {onRefresh && (
          <button
            onClick={() => onRefresh()}
            className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Assess Now</span>
          </button>
        )}
      </div>
    );
  }

  const { authenticity_score, verdict, flags = [], matched_brand } = assessment;
  const checks = assessment.checks || {
    brandCheck: DEFAULT_CHECK,
    fssaiCheck: DEFAULT_CHECK,
    barcodeCheck: DEFAULT_CHECK,
    batchCheck: DEFAULT_CHECK,
    geoCheck: DEFAULT_CHECK,
    formulaCheck: DEFAULT_CHECK,
  };
  const scorePercent = Math.round((authenticity_score ?? 0) * 100);

  const verdictConfig = {
    AUTHENTIC: {
      title: "Genuine Brand Verification Passed",
      subtitle: "Packaging parameters align with manufacturer master specifications.",
      bg: "bg-emerald-50/70 border-emerald-200 text-emerald-950",
      badgeBg: "bg-emerald-600 text-white",
      barColor: "bg-emerald-600",
      icon: ShieldCheck,
      iconColor: "text-emerald-600",
      accentBg: "bg-white border border-emerald-200",
    },
    SUSPECTED_FAKE: {
      title: "Suspected Counterfeit / Packaging Anomaly",
      subtitle: "One or more critical identifiers diverge from verified brand templates.",
      bg: "bg-amber-50/70 border-amber-200 text-amber-950",
      badgeBg: "bg-amber-600 text-white",
      barColor: "bg-amber-500",
      icon: ShieldAlert,
      iconColor: "text-amber-600",
      accentBg: "bg-white border border-amber-200",
    },
    CRITICAL_COUNTERFEIT_RISK: {
      title: "CRITICAL COUNTERFEIT RISK — DO NOT CONSUME",
      subtitle: "Multiple severe fraud indicators detected (licensing, formula, or trademark spoof).",
      bg: "bg-rose-50/70 border-rose-200 text-rose-950",
      badgeBg: "bg-rose-600 text-white",
      barColor: "bg-rose-600",
      icon: ShieldX,
      iconColor: "text-rose-600",
      accentBg: "bg-white border border-rose-200",
    },
  }[verdict];

  const VerdictIcon = verdictConfig.icon;

  const handleSimulateGeo = async (city: string) => {
    if (!onRefresh) return;
    setIsSimulating(true);
    try {
      await onRefresh({ city });
    } finally {
      setIsSimulating(false);
    }
  };

  const handleVerifyBarcode = async (code: string) => {
    if (!onRefresh || !code.trim()) return;
    setIsSimulating(true);
    try {
      await onRefresh({ barcode: code.trim() });
    } finally {
      setIsSimulating(false);
    }
  };

  const handleVerifyBatch = async (batch: string) => {
    if (!onRefresh || !batch.trim()) return;
    setIsSimulating(true);
    try {
      await onRefresh({ batchNumber: batch.trim() });
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className={`rounded-2xl border transition-all shadow-sm overflow-hidden ${verdictConfig.bg}`}>
      {/* Top Header Card */}
      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-sm shrink-0 ${verdictConfig.accentBg}`}
          >
            <VerdictIcon className={`w-7 h-7 ${verdictConfig.iconColor}`} />
          </div>

          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full tracking-wide ${verdictConfig.badgeBg}`}
              >
                {verdict.replace(/_/g, " ")}
              </span>
              {matched_brand && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">
                  Brand Spec: <strong>{matched_brand}</strong>
                </span>
              )}
            </div>

            <h2 className="text-lg font-bold text-slate-900 mt-1">{verdictConfig.title}</h2>
            <p className="text-xs text-slate-600 mt-0.5">{verdictConfig.subtitle}</p>
          </div>
        </div>

        {/* Score Radial / Progress Bar */}
        <div className="flex items-center gap-4 self-end sm:self-center shrink-0">
          <div className="text-right">
            <div className="text-2xl font-black text-slate-900 tracking-tight">{scorePercent}%</div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Authenticity Score
            </div>
            <div className="w-28 h-2 bg-slate-200 rounded-full mt-1 overflow-hidden">
              <div
                className={`h-full ${verdictConfig.barColor} transition-all duration-500`}
                style={{ width: `${scorePercent}%` }}
              />
            </div>
          </div>

          <button
            onClick={() => setExpanded(!expanded)}
            className="p-2 rounded-xl bg-white hover:bg-slate-50 text-slate-600 transition-colors border border-slate-200 shadow-sm"
            title={expanded ? "Collapse verification breakdown" : "Expand breakdown"}
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Expanded Breakdown */}
      {expanded && (
        <div className="border-t border-slate-200 bg-white p-4 sm:p-5 space-y-5">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              <span>Packaging Integrity & Statutory Audit Checks</span>
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <CheckCard
                icon={FileCheck2}
                label="Brand Trademark"
                status={checks.brandCheck?.status || "not_checked"}
                detail={checks.brandCheck?.details || DEFAULT_CHECK.details}
              />

              <CheckCard
                icon={Hash}
                label="FSSAI License # (14-Digit)"
                status={checks.fssaiCheck?.status || "not_checked"}
                detail={checks.fssaiCheck?.details || DEFAULT_CHECK.details}
              />

              <CheckCard
                icon={Barcode}
                label="EAN-13 / GS1 Barcode"
                status={checks.barcodeCheck?.status || "not_checked"}
                detail={checks.barcodeCheck?.details || DEFAULT_CHECK.details}
                actionLabel={
                  checks.barcodeCheck?.status === "not_checked" ? "Test Barcode" : "Verify Barcode"
                }
                onAction={() => setShowBarcodeDrawer(!showBarcodeDrawer)}
              />

              <CheckCard
                icon={Hash}
                label="Statutory Batch / Lot No"
                status={checks.batchCheck?.status || "not_checked"}
                detail={checks.batchCheck?.details || DEFAULT_CHECK.details}
                actionLabel={
                  checks.batchCheck?.status === "failed" ? "Provide Batch No" : "Verify Batch No"
                }
                onAction={() => setShowBatchDrawer(!showBatchDrawer)}
              />

              <CheckCard
                icon={MapPin}
                label="Geo-Routing Distribution"
                status={checks.geoCheck?.status || "not_checked"}
                detail={checks.geoCheck?.details || DEFAULT_CHECK.details}
                actionLabel="Simulate City"
                onAction={() => setShowSimulateGeo(!showSimulateGeo)}
              />

              <CheckCard
                icon={FileCheck2}
                label="Golden Formula Alignment"
                status={checks.formulaCheck?.status || "not_checked"}
                detail={checks.formulaCheck?.details || DEFAULT_CHECK.details}
              />
            </div>
          </div>

          {qrPayloads.length > 0 && (
            <div className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-200 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-950">
                <QrCode className="w-4 h-4 text-sky-600" />
                <span>Decoded Packaging QR Payloads ({qrPayloads.length})</span>
              </div>
              <div className="space-y-1.5">
                {qrPayloads.map((qr, idx) => {
                  const brandHint = matched_brand?.toLowerCase().replace(/[^a-z0-9]/g, "");
                  const domainMatchesBrand = Boolean(
                    qr.domain && brandHint && qr.domain.toLowerCase().replace(/[^a-z0-9]/g, "").includes(brandHint)
                  );
                  return (
                    <div
                      key={`${qr.data}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 bg-white border border-sky-200 rounded-lg px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-slate-800 truncate">{qr.data}</span>
                        {qr.domain && (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                              domainMatchesBrand
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-slate-100 text-slate-700 border-slate-200"
                            }`}
                          >
                            {qr.domain}
                          </span>
                        )}
                      </div>
                      {qr.isUrl && /^https?:\/\//i.test(qr.data) && (
                        <a
                          href={qr.data}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-700 hover:underline shrink-0"
                        >
                          <span>Inspect Link</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Interactive Geo-Routing Simulation Drawer (Light Mode) */}
          {showSimulateGeo && onRefresh && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Navigation className="w-4 h-4 text-emerald-600" />
                  <span className="text-xs font-bold">Simulate Scan City / Supply Chain Node</span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Tests unauthorized supply chain diversion
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Enter city (e.g. Patna, Ranchi, Bengaluru, Mumbai)"
                  value={testCity}
                  onChange={(e) => setTestCity(e.target.value)}
                  className="text-xs bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 flex-1 min-w-[200px]"
                />
                <button
                  onClick={() => handleSimulateGeo(testCity)}
                  disabled={!testCity || isSimulating}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  {isSimulating ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <MapPin className="w-3.5 h-3.5" />
                  )}
                  <span>Test Geo Diversion</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <span>Quick tests:</span>
                <button
                  type="button"
                  onClick={() => {
                    setTestCity("Bengaluru");
                    handleSimulateGeo("Bengaluru");
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-emerald-50 text-emerald-700 font-medium"
                >
                  Bengaluru (Authorized)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTestCity("Patna");
                    handleSimulateGeo("Patna");
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-rose-50 text-rose-700 font-medium"
                >
                  Patna (Diversion)
                </button>
              </div>
            </div>
          )}

          {/* Interactive Barcode Verification Drawer (Light Mode) */}
          {showBarcodeDrawer && onRefresh && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Barcode className="w-4 h-4 text-emerald-600" />
                  <span className="text-xs font-bold">Verify Packaging Barcode (EAN-13 / GS1)</span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Validates modulo-10 checksum & brand registration
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Enter 13-digit EAN barcode (e.g. 8901491101813)"
                  value={testBarcode}
                  onChange={(e) => setTestBarcode(e.target.value)}
                  className="text-xs bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 flex-1 min-w-[200px]"
                />
                <button
                  onClick={() => handleVerifyBarcode(testBarcode)}
                  disabled={!testBarcode || isSimulating}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  {isSimulating ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Barcode className="w-3.5 h-3.5" />
                  )}
                  <span>Audit Barcode</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span>Sample authentic barcodes:</span>
                <button
                  type="button"
                  onClick={() => {
                    setTestBarcode("8901491101813");
                    handleVerifyBarcode("8901491101813");
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-emerald-50 text-emerald-700 font-mono text-[10px]"
                >
                  8901491101813 (Lay&apos;s Cream &amp; Onion)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTestBarcode("8901491101991");
                    handleVerifyBarcode("8901491101991");
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-emerald-50 text-emerald-700 font-mono text-[10px]"
                >
                  8901491101991 (Lay&apos;s Magic Masala)
                </button>
              </div>
            </div>
          )}

          {/* Interactive Batch Code Verification Drawer (Light Mode) */}
          {showBatchDrawer && onRefresh && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Hash className="w-4 h-4 text-emerald-600" />
                  <span className="text-xs font-bold">Verify Statutory Batch / Lot Code</span>
                </div>
                <span className="text-[11px] text-slate-500">
                  Verifies presence & template regex compliance
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Enter packaging batch code (e.g. 2.9/N3 270926◊, PEP10294)"
                  value={testBatch}
                  onChange={(e) => setTestBatch(e.target.value)}
                  className="text-xs bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 flex-1 min-w-[200px]"
                />
                <button
                  onClick={() => handleVerifyBatch(testBatch)}
                  disabled={!testBatch || isSimulating}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  {isSimulating ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Hash className="w-3.5 h-3.5" />
                  )}
                  <span>Verify Batch Code</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span>Quick batch samples:</span>
                <button
                  type="button"
                  onClick={() => {
                    setTestBatch("2.9/N3 270926◊");
                    handleVerifyBatch("2.9/N3 270926◊");
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-emerald-50 text-emerald-700 font-mono text-[10px]"
                >
                  2.9/N3 270926◊ (Pack Batch)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTestBatch("PEP10294");
                    handleVerifyBatch("PEP10294");
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-emerald-50 text-emerald-700 font-mono text-[10px]"
                >
                  PEP10294
                </button>
              </div>
            </div>
          )}

          {/* Anomaly Flags List */}
          {flags.length > 0 && (
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-rose-700 mb-2.5 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Detected Discrepancies & Counterfeit Flags ({flags.length})</span>
              </h4>

              <div className="space-y-2">
                {flags.map((flag, idx) => (
                  <FlagItem key={`${flag.code}-${idx}`} flag={flag} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CheckCard({
  icon: Icon,
  label,
  status,
  detail,
  actionLabel,
  onAction,
}: {
  icon: any;
  label: string;
  status: "passed" | "warning" | "failed" | "not_checked";
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const statusStyles = {
    passed: {
      border: "border-emerald-200 bg-emerald-50/60",
      badge: "bg-emerald-100 text-emerald-800 border-emerald-200",
      badgeText: "VERIFIED",
    },
    warning: {
      border: "border-amber-200 bg-amber-50/60",
      badge: "bg-amber-100 text-amber-800 border-amber-200",
      badgeText: "WARNING",
    },
    failed: {
      border: "border-rose-200 bg-rose-50/60",
      badge: "bg-rose-100 text-rose-800 border-rose-200",
      badgeText: "FAILED",
    },
    not_checked: {
      border: "border-slate-200 bg-slate-50",
      badge: "bg-slate-100 text-slate-600 border-slate-200",
      badgeText: "UNTESTED",
    },
  }[status];

  return (
    <div className={`p-3.5 rounded-xl border transition-all ${statusStyles.border}`}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5">
          <Icon className="w-3.5 h-3.5 text-slate-600" />
          <span className="text-xs font-bold text-slate-900">{label}</span>
        </div>
        <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${statusStyles.badge}`}>
          {statusStyles.badgeText}
        </span>
      </div>

      <p className="text-[11px] text-slate-600 leading-snug line-clamp-2">{detail}</p>

      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-2 text-[10px] font-bold text-emerald-700 hover:text-emerald-900 underline flex items-center gap-1"
        >
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
}

function FlagItem({ flag }: { flag: AnomalyFlag }) {
  const severityBadge = {
    CRITICAL: "bg-rose-600 text-white",
    HIGH: "bg-rose-50 text-rose-800 border border-rose-200",
    MEDIUM: "bg-amber-50 text-amber-800 border border-amber-200",
    LOW: "bg-slate-100 text-slate-700 border border-slate-200",
  }[flag.severity];

  return (
    <div className="p-3 rounded-xl bg-white border border-slate-200 text-xs shadow-sm space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`text-[10px] font-mono font-extrabold px-2 py-0.5 rounded ${severityBadge}`}>
            {flag.severity}
          </span>
          <span className="font-mono text-[11px] font-bold text-slate-700">[{flag.code}]</span>
        </div>
      </div>

      <p className="font-medium text-slate-900">{flag.description}</p>

      {(flag.expected || flag.detected) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-1 mt-1 border-t border-slate-100">
          {flag.expected && (
            <div className="bg-slate-50 p-1.5 rounded border border-slate-200">
              <span className="text-slate-500 font-semibold block text-[10px]">EXPECTED SPEC:</span>
              <span className="font-mono text-slate-700 break-words">{flag.expected}</span>
            </div>
          )}
          {flag.detected && (
            <div className="bg-rose-50 p-1.5 rounded border border-rose-200">
              <span className="text-rose-600 font-semibold block text-[10px]">DETECTED ON PACK:</span>
              <span className="font-mono text-rose-900 font-bold break-words">{flag.detected}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
