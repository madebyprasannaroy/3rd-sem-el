"use client";

/**
 * ConnectivityPill.tsx — Passive status pill that auto-updates
 * Shows "Online" or "Auto-Offline: Local OCR & Rules Active"
 * without blocking the inspector workflow.
 */

import { useEffect, useState } from "react";
import { Wifi, WifiOff, Loader2 } from "lucide-react";
import {
  subscribeTransport,
  type TransportState,
  type ConnectivityStatus,
} from "@/lib/network/inspectionTransport";

export default function ConnectivityPill() {
  const [state, setState] = useState<TransportState>({
    status: "online",
    label: "Online",
    fellBackToOffline: false,
    lastCheckedAt: null,
  });

  useEffect(() => {
    const unsub = subscribeTransport((s) => setState(s));
    return unsub;
  }, []);

  const statusConfig: Record<
    ConnectivityStatus,
    { bg: string; text: string; border: string; icon: React.ReactNode; dot: string }
  > = {
    online: {
      bg: "bg-emerald-900/40",
      text: "text-emerald-300",
      border: "border-emerald-700/50",
      icon: <Wifi className="w-3 h-3" />,
      dot: "bg-emerald-400",
    },
    offline: {
      bg: "bg-amber-900/40",
      text: "text-amber-300",
      border: "border-amber-700/50",
      icon: <WifiOff className="w-3 h-3" />,
      dot: "bg-amber-400",
    },
    checking: {
      bg: "bg-slate-800/60",
      text: "text-slate-300",
      border: "border-slate-600/50",
      icon: <Loader2 className="w-3 h-3 animate-spin" />,
      dot: "bg-slate-400",
    },
  };

  const config = statusConfig[state.status];

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all duration-300 ${config.bg} ${config.text} ${config.border}`}
      title={
        state.fellBackToOffline
          ? "Network request failed — automatically switched to local OCR and rules engine"
          : state.status === "offline"
            ? "Device offline — using local Tesseract OCR and Legal Metrology rules"
            : "Connected to server — using Gemini Vision OCR"
      }
    >
      <span className={`w-1.5 h-1.5 rounded-full ${config.dot} ${state.status === "online" ? "" : "animate-pulse"}`} />
      {config.icon}
      <span className="truncate max-w-[200px] sm:max-w-none">{state.label}</span>
    </div>
  );
}

