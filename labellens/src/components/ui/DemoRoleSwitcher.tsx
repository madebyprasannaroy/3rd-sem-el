"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { User, Factory, ShieldAlert, Sparkles, CheckCircle2 } from "lucide-react";
import type { Role } from "@/core/roles";
import { getPortalPathForRole } from "@/core/roleView";

interface DemoRoleSwitcherProps {
  currentRole: Role;
  isDemo?: boolean;
}

export default function DemoRoleSwitcher({ currentRole, isDemo = false }: DemoRoleSwitcherProps) {
  const router = useRouter();
  const [activeRole, setActiveRole] = useState<Role>(currentRole);
  const [switching, setSwitching] = useState(false);
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    setActiveRole(currentRole);
  }, [currentRole]);

  async function handleSwitch(role: Role) {
    const targetPortal = getPortalPathForRole(role);
    if (
      role === activeRole &&
      isDemo &&
      typeof window !== "undefined" &&
      window.location.pathname === targetPortal
    ) {
      return;
    }
    setSwitching(true);
    try {
      await fetch("/api/auth/demo-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      setActiveRole(role);
      router.refresh();
      setTimeout(() => {
        window.location.href = targetPortal;
      }, 150);
    } catch (e) {
      console.error("Failed to switch demo persona:", e);
      setSwitching(false);
    }
  }

  if (minimized) {
    return (
      <button
        onClick={() => setMinimized(false)}
        className="fixed bottom-4 right-4 z-50 bg-white text-slate-800 px-3.5 py-2 rounded-full shadow-lg text-xs flex items-center gap-2 border border-slate-200 hover:bg-slate-50 transition-all"
        title="Open Demo Persona Switcher"
      >
        <Sparkles className="w-3.5 h-3.5 text-amber-600" />
        <span>
          Role: <strong className="capitalize">{activeRole}</strong>
        </span>
      </button>
    );
  }

  return (
    <div className="relative z-30 bg-slate-100 text-slate-700 border-b border-slate-200 px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <span className="flex h-2 w-2 relative">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600" />
        </span>
        <span className="font-semibold text-slate-800 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-amber-600" />
          <span>Demo Persona Switcher</span>
        </span>
        <span className="hidden sm:inline text-slate-300">|</span>
        <span className="hidden sm:inline text-slate-500">1-click isolated portal view:</span>
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        <button
          onClick={() => handleSwitch("customer")}
          disabled={switching}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-all ${
            activeRole === "customer"
              ? "bg-emerald-600 text-white shadow-sm"
              : "bg-white text-slate-700 border border-slate-200 hover:bg-emerald-50 hover:text-emerald-800"
          }`}
        >
          <User className="w-3.5 h-3.5" />
          <span>Customer</span>
          {activeRole === "customer" && <CheckCircle2 className="w-3 h-3 ml-0.5" />}
        </button>

        <button
          onClick={() => handleSwitch("manufacturer")}
          disabled={switching}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-all ${
            activeRole === "manufacturer"
              ? "bg-sky-600 text-white shadow-sm"
              : "bg-white text-slate-700 border border-slate-200 hover:bg-sky-50 hover:text-sky-800"
          }`}
        >
          <Factory className="w-3.5 h-3.5" />
          <span>Manufacturer</span>
          {activeRole === "manufacturer" && <CheckCircle2 className="w-3 h-3 ml-0.5" />}
        </button>

        <button
          onClick={() => handleSwitch("inspector")}
          disabled={switching}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-all ${
            activeRole === "inspector"
              ? "bg-amber-600 text-white shadow-sm"
              : "bg-white text-slate-700 border border-slate-200 hover:bg-amber-50 hover:text-amber-800"
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>Inspector</span>
          {activeRole === "inspector" && <CheckCircle2 className="w-3 h-3 ml-0.5" />}
        </button>

        <button
          onClick={() => setMinimized(true)}
          className="ml-1 text-slate-400 hover:text-slate-700 px-1.5 py-0.5 rounded text-[11px]"
          title="Minimize bar"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
