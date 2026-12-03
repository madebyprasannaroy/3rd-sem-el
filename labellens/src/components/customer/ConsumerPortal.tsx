"use client";
import { useEffect,useState } from "react";
import SupplyChainConsole from "@/components/supply-chain/SupplyChainConsole";
import OfflineSyncBanner from "@/components/ui/OfflineSyncBanner";
import CustomerDashboard from "@/components/dashboard/CustomerDashboard";
import CustomerWorkspace from "./CustomerWorkspace";
import type { ScanRow } from "@/components/LiveScanList";

export default function ConsumerPortal({ initialScans, userId, isDemo = false }: { initialScans: ScanRow[]; userId: string; isDemo?: boolean }) {
  const [tab, setTab] = useState<"summary" | "review">("summary");
  useEffect(()=>{if(new URLSearchParams(window.location.search).get("view")==="review")setTab("review");},[]);
  return <>
    <OfflineSyncBanner userId={userId} />
    <SupplyChainConsole role="customer" demo={isDemo}/>
    <nav className="mb-5 flex flex-wrap gap-2" aria-label="Consumer views">
      <button className={`rounded-xl border px-4 py-2 text-sm font-semibold ${tab === "summary" ? "bg-emerald-600 text-white" : "bg-white text-slate-700"}`} aria-pressed={tab === "summary"} onClick={() => setTab("summary")}>Pack summaries & assistant</button>
      <button className={`rounded-xl border px-4 py-2 text-sm font-semibold ${tab === "review" ? "bg-emerald-600 text-white" : "bg-white text-slate-700"}`} aria-pressed={tab === "review"} onClick={() => setTab("review")}>Review, verify & report</button>
    </nav>
    {tab === "summary" ? <CustomerDashboard initialScans={initialScans} userId={userId} /> : <div className="ll-workspace"><CustomerWorkspace userId={userId} initialRecords={initialScans.map(s => ({ ...s, record_type: "customer_scan", scan_state: null }))} /></div>}
  </>;
}
