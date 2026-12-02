"use client";
import { useEffect, useState } from "react";

export const THEME_KEY = "labellens-theme";
export default function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const sync = () => setDark(document.documentElement.classList.contains("dark"));
    const storage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY) return;
      const isDark = event.newValue === "dark" || (!event.newValue && matchMedia("(prefers-color-scheme: dark)").matches);
      document.documentElement.classList.toggle("dark", isDark); sync();
    };
    sync(); window.addEventListener("storage", storage);
    return () => window.removeEventListener("storage", storage);
  }, []);
  function toggle() {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next); setDark(next);
    try { localStorage.setItem(THEME_KEY, next ? "dark" : "light"); } catch { /* Theme still works if persistence is blocked. */ }
  }
  return <button className="theme-toggle secondary inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-slate-600" type="button" onClick={toggle} aria-label="Dark mode" aria-pressed={dark}>
    <span aria-hidden="true" className="theme-icon">◐</span><span className="hidden md:inline">Appearance</span><span className="theme-mode hidden lg:inline" aria-hidden="true">{dark ? "DARK" : "LIGHT"}</span>
  </button>;
}
