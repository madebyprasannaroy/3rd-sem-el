"use client";

import { useState } from "react";
import {
  ScanLine,
  Lock,
  Mail,
  ArrowRight,
  ShieldCheck,
  Sparkles,
  User,
  Factory,
  ShieldAlert,
  AlertCircle,
} from "lucide-react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import type { Role } from "@/core/roles";
import { getPortalPathForRole } from "@/core/roleView";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Signs in strictly via Supabase Auth (never bypasses failed passwords)
  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { error: sbError } = await supabaseBrowser().auth.signInWithPassword({
        email,
        password,
      });

      if (sbError) {
        setError(sbError.message || "Invalid email or password.");
        setBusy(false);
        return;
      }

      // Clear any lingering demo role cookie when signing in as a real user
      await fetch("/api/auth/demo-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear: true }),
      }).catch(() => {});

      window.location.href = "/dashboard";
    } catch {
      setError("Authentication service unreachable. Please check your connection or use a demo persona below.");
      setBusy(false);
    }
  }

  // Explicit 1-Click Demo Persona Sign-In
  async function quickDemoLogin(role: Role) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/demo-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        throw new Error("Failed to switch demo role");
      }
      window.location.href = getPortalPathForRole(role);
    } catch {
      setError("Failed to enter demo mode");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4 relative overflow-hidden">
      {/* Subtle Light Mode ambient accents */}
      <div className="absolute -top-24 -left-24 w-96 h-96 bg-emerald-200/40 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-amber-100/60 rounded-full blur-3xl pointer-events-none" />

      <div className="max-w-md w-full relative z-10 space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-600 text-white shadow-md mb-1 ring-4 ring-emerald-100">
            <ScanLine className="w-8 h-8" />
          </div>
          <div className="flex items-center justify-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              LabelLens
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
              <span>🇮🇳</span> India Edition
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 max-w-xs mx-auto">
            AI Food Label Intelligence & Packaging Compliance (FSSAI & Legal Metrology)
          </p>
        </div>

        {/* Login Card */}
        <div className="bg-white rounded-2xl shadow-lg border border-slate-200/90 overflow-hidden transition-all duration-200">
          <form onSubmit={signIn} className="p-6 sm:p-8 space-y-4">
            <div>
              <label htmlFor="email" className="block text-xs font-bold text-slate-700 mb-1.5">
                Account Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  id="email"
                  name="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@labellens.test"
                  required
                  autoComplete="email"
                  className="w-full text-sm text-slate-900 pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 focus:bg-white focus:outline-none transition-all"
                />
              </div>
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-bold text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  id="password"
                  name="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  autoComplete="current-password"
                  className="w-full text-sm text-slate-900 pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 focus:bg-white focus:outline-none transition-all"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm rounded-xl shadow-sm hover:shadow transition-all flex items-center justify-center gap-2"
            >
              <span>{busy ? "Authenticating…" : "Sign In to Platform"}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* 1-Click Demo Personas (Explicit Evaluator Mode) */}
          <div className="bg-slate-50/90 p-6 border-t border-slate-200">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="w-4 h-4 text-amber-600" />
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                1-Click Evaluator Personas
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => quickDemoLogin("customer")}
                className="p-3 rounded-xl border border-slate-200 hover:border-emerald-500 bg-white hover:bg-emerald-50 text-slate-800 hover:text-emerald-900 transition-all flex flex-col items-center text-center group shadow-sm"
              >
                <div className="p-1.5 rounded-lg bg-emerald-100 text-emerald-700 mb-1.5 group-hover:scale-105 transition-transform">
                  <User className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold block">Consumer</span>
                <span className="text-[10px] text-slate-500 block mt-0.5">Nutrition & Q&A</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => quickDemoLogin("manufacturer")}
                className="p-3 rounded-xl border border-slate-200 hover:border-sky-500 bg-white hover:bg-sky-50 text-slate-800 hover:text-sky-900 transition-all flex flex-col items-center text-center group shadow-sm"
              >
                <div className="p-1.5 rounded-lg bg-sky-100 text-sky-700 mb-1.5 group-hover:scale-105 transition-transform">
                  <Factory className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold block">Manufacturer</span>
                <span className="text-[10px] text-slate-500 block mt-0.5">Pre-Print Audit</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => quickDemoLogin("inspector")}
                className="p-3 rounded-xl border border-slate-200 hover:border-amber-500 bg-white hover:bg-amber-50 text-slate-800 hover:text-amber-900 transition-all flex flex-col items-center text-center group shadow-sm"
              >
                <div className="p-1.5 rounded-lg bg-amber-100 text-amber-700 mb-1.5 group-hover:scale-105 transition-transform">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold block">Inspector</span>
                <span className="text-[10px] text-slate-500 block mt-0.5">Live Feed & Rules</span>
              </button>
            </div>
          </div>
        </div>

        {/* Security & Statutory Notice */}
        <div className="text-center text-xs text-slate-500 space-y-1">
          <p className="flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Authenticated Sessions • Strict Row-Level Security</span>
          </p>
          <p className="text-[11px] text-slate-500">
            Seed accounts: customer@labellens.test • manufacturer@labellens.test • inspector@labellens.test
          </p>
        </div>
      </div>
    </div>
  );
}
