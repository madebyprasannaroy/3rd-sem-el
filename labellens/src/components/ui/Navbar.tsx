"use client";

import { setLocalAccount } from "@/lib/localScanCache";
import Link from "next/link";
import { useState } from "react";
import { QrCode, ScanLine, LogOut, ShieldCheck } from "lucide-react";
import type { Role } from "@/core/roles";
import { getPortalPathForRole, getRoleViewConfig } from "@/core/roleView";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import ThemeToggle from "@/components/ThemeToggle";
import ConnectivityPill from "@/components/ui/ConnectivityPill";

interface NavbarProps {
  role?: Role;
  userEmail?: string;
}

export default function Navbar({ role = "customer", userEmail }: NavbarProps) {
  const [loggingOut, setLoggingOut] = useState(false);

  const roleLabels: Record<Role, { label: string; badgeClass: string; desc: string }> = {
    customer: {
      label: "Consumer Portal",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      desc: "Nutrition & Pack Summary",
    },
    manufacturer: {
      label: "Manufacturer Portal",
      badgeClass: "bg-sky-50 text-sky-700 border-sky-200",
      desc: "Draft-Label & Pre-Print Compliance",
    },
    inspector: {
      label: "Inspector Portal",
      badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
      desc: "Rule Verification & Governance",
    },
  };

  const portalPath = getPortalPathForRole(role);
  const viewConfig = getRoleViewConfig(role);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/demo-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear: true }),
      });
      await supabaseBrowser().auth.signOut();
      setLocalAccount(null);
      if ("caches" in window) { for (const name of await caches.keys()) if(name.startsWith("labellens-pages-")) await caches.delete(name); }
    } catch (e) {
      console.error("Sign out error:", e);
    } finally {
      window.location.href = "/login";
    }
  }

  const roleMeta = roleLabels[role] || roleLabels.customer;

  return (
    <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 text-slate-900 sticky top-0 z-40 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
        {/* Brand logo & Indian regulatory badge */}
        <div className="flex items-center gap-3 min-w-0">
          <Link href={portalPath} className="flex items-center gap-2.5 group">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center text-white shadow-sm group-hover:bg-emerald-700 transition-colors shrink-0">
              <ScanLine className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-lg text-slate-900 tracking-tight">LabelLens</span>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                  <span className="text-[11px]">🇮🇳</span> India Edition
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-none truncate">{viewConfig.portalSubtitle}</p>
            </div>
          </Link>
        </div>

        {/* Center / Role identifier */}
        <div className="hidden md:flex items-center gap-2">
          <Link
            href={portalPath}
            className={`px-2.5 py-1 text-xs font-semibold rounded-full border ${roleMeta.badgeClass} flex items-center gap-1.5 hover:opacity-90 transition-opacity`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {roleMeta.label}
          </Link>
          <span className="text-xs text-slate-300">•</span>
          <span className="text-xs text-slate-500">{roleMeta.desc}</span>
        </div>

        {/* Right action controls */}
        <div className="flex items-center gap-1.5 sm:gap-2.5">
          <span className="hidden xl:inline text-xs text-slate-500 max-w-40 truncate" title={userEmail}>{userEmail}</span>
          <ThemeToggle />
          <ConnectivityPill />
          <Link
            href={role === "manufacturer" ? "/scan/new?type=draft_label" : "/scan/new"}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-all duration-200"
          >
            <QrCode className="w-4 h-4" />
            <span className="hidden sm:inline">
              {role === "manufacturer" ? "Upload Draft Label" : "Capture Pack"}
            </span>
            <span className="sm:hidden">Scan</span>
          </Link>

          <button
            onClick={handleLogout}
            disabled={loggingOut}
            title="Sign out of session"
            aria-label="Sign out"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors border border-slate-200/80"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
