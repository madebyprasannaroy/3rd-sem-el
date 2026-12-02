"use client";
import { scanCacheKey } from "@/lib/localScanCache";

import { useState, useEffect } from "react";
import { Globe2, ShieldAlert, ExternalLink, X, Loader2, AlertCircle } from "lucide-react";

interface FieldItem {
  key: string;
  value: string | null;
  unit?: string | null;
}

interface CompareResponse {
  scanId: string;
  matched: boolean;
  message?: string;
  indianProduct: {
    market: string;
    title: string;
    servingSize: string;
    sugarPer100g: string;
    saltOrSodium: string;
    saturatedFat: string;
    energyKcal?: string;
    palmOilOrFat: string;
  };
  internationalCounterpart: {
    market: string;
    title: string;
    servingSize: string;
    sugarPer100g: string;
    saltOrSodium: string;
    saturatedFat: string;
    energyKcal?: string;
    palmOilOrFat: string;
    additives?: string[];
    sourceDatabase?: string;
    sourceUrl?: string;
  } | null;
  factualDifferences: {
    metric: string;
    india: string;
    international: string;
    delta: string;
  }[];
  disclaimer: string;
}

interface InternationalComparisonProps {
  scanId: string;
  fields?: FieldItem[];
  productTitle?: string;
  isOpen: boolean;
  onClose: () => void;
}

export default function InternationalComparison({
  scanId,
  fields = [],
  productTitle,
  isOpen,
  onClose,
}: InternationalComparisonProps) {
  const [counterpartBarcode,setCounterpartBarcode]=useState("");
  const [counterpartInput,setCounterpartInput]=useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CompareResponse | null>(null);

  useEffect(() => {
    if (!isOpen || !scanId) return;
    let cancelled = false;

    const loadComparison = async () => {
      setLoading(true);
      setError(null);

      let fallbackFields = fields;
      let resolvedTitle = productTitle;
      if (fallbackFields.length === 0 && typeof window !== "undefined") {
        try {
          const raw = localStorage.getItem(scanCacheKey(scanId));
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.extraction?.fields)) {
              fallbackFields = parsed.extraction.fields;
            }
            if (!resolvedTitle && parsed?.title) {
              resolvedTitle = parsed.title;
            }
          }
        } catch {}
      }

      try {
        const res = await fetch(`/api/scans/${scanId}/compare`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            counterpartBarcode,
            title: resolvedTitle,
            fields: fallbackFields,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error || `Comparison failed (${res.status})`);
        }
        if (!cancelled) setData(json);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Failed to query Open Food Facts");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadComparison();
    return () => {
      cancelled = true;
    };
  }, [isOpen, scanId, fields, productTitle, counterpartBarcode]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/35 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden">
        {/* Light Mode Header */}
        <div className="bg-white text-slate-900 p-4 sm:p-5 flex items-center justify-between border-b border-slate-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 border border-sky-200 flex items-center justify-center">
              <Globe2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold flex items-center gap-2 text-slate-900">
                <span>International Benchmark Comparison</span>
                <span className="text-[11px] bg-sky-50 text-sky-700 border border-sky-200 px-2 py-0.5 rounded-full font-mono">
                  Open Food Facts
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                Comparing Indian domestic formulation against live Open Food Facts records
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close comparison modal"
            className="text-slate-400 hover:text-slate-800 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4" onSubmit={e=>{e.preventDefault();setCounterpartBarcode(counterpartInput.trim());}}><label className="flex-1 text-xs font-semibold">Counterpart barcode (optional)<input className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" value={counterpartInput} maxLength={20} inputMode="numeric" onChange={e=>setCounterpartInput(e.target.value)} placeholder="EAN / UPC printed on the UK or EU pack"/></label><button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">Compare this counterpart</button></form>
        {/* Statutory Factual Neutrality Banner */}
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-950">Statutory Factual Neutrality Notice:</p>
            <p className="text-amber-800 mt-0.5">
              Factual differences only for consumer information. Not a certification, quality verdict, or legal evaluation.
              Packaged recipes may legitimately differ due to regional shelf-life stability, climate, or national regulatory standards.
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-600">
              <Loader2 className="w-7 h-7 animate-spin text-sky-600" />
              <p className="text-sm font-semibold">Querying live Open Food Facts database…</p>
            </div>
          ) : error ? (
            <div className="p-5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>{error}</span>
            </div>
          ) : data && !data.matched ? (
            <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-2">
              <p className="text-sm font-bold text-slate-800">
                No International Counterpart Match Found
              </p>
              <p className="text-xs text-slate-600 max-w-lg mx-auto">
                {data.message ||
                  "Open Food Facts did not return a matching UK/EU counterpart for this barcode or product name."}
              </p>
              <div className="mt-4 pt-4 border-t border-slate-200 text-left max-w-md mx-auto text-xs space-y-1 text-slate-700">
                <p>
                  <strong>Scanned Product:</strong> {data.indianProduct.title}
                </p>
                <p>
                  <strong>Sugar / 100g:</strong> {data.indianProduct.sugarPer100g}
                </p>
                <p>
                  <strong>Sodium:</strong> {data.indianProduct.saltOrSodium}
                </p>
                <p>
                  <strong>Oil Base:</strong> {data.indianProduct.palmOilOrFat}
                </p>
              </div>
            </div>
          ) : data && data.internationalCounterpart ? (
            <div className="space-y-4 overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <span>
                  <strong>India:</strong> {data.indianProduct.title}
                </span>
                <span>
                  <strong>Counterpart:</strong> {data.internationalCounterpart.title} (
                  {data.internationalCounterpart.market})
                </span>
              </div>

              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-3">Attribute / Metric</th>
                    <th className="py-3 px-3 bg-amber-50/70 text-amber-950 rounded-tl-lg">
                      🇮🇳 Indian Scan
                    </th>
                    <th className="py-3 px-3 bg-sky-50/70 text-sky-950 rounded-tr-lg">
                      🌍 International Counterpart
                    </th>
                    <th className="py-3 px-3 text-slate-600">Factual Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs sm:text-sm">
                  {data.factualDifferences.map((row, idx) => (
                    <tr key={idx}>
                      <td className="py-3 px-3 font-semibold text-slate-800">{row.metric}</td>
                      <td className="py-3 px-3 bg-amber-50/30 font-medium text-slate-900">
                        {row.india}
                      </td>
                      <td className="py-3 px-3 bg-sky-50/30 font-medium text-slate-900">
                        {row.international}
                      </td>
                      <td className="py-3 px-3 text-slate-700 font-medium">{row.delta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <div className="flex items-center gap-1.5">
            <span>Benchmark Data Source:</span>
            <a
              href={data?.internationalCounterpart?.sourceUrl || "https://world.openfoodfacts.org"}
              target="_blank"
              rel="noreferrer"
              className="text-sky-600 hover:underline flex items-center gap-0.5 font-medium"
            >
              Open Food Facts Database <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-colors font-medium text-xs ml-auto"
          >
            Close Comparison
          </button>
        </div>
      </div>
    </div>
  );
}
