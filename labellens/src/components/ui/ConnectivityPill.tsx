"use client";

/**
 * ConnectivityPill.tsx — Light Mode passive status pill that auto-updates
 * Shows "Online" or "Auto-Offline: Local OCR & Rules Active".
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
      bg: "bg-emerald-50",
      text: "text-emerald-700",
      border: "border-emerald-200",
      icon: <Wifi className="w-3 h-3" />,
      dot: "bg-emerald-600",
    },
    offline: {
      bg: "bg-amber-50",
      text: "text-amber-700",
      border: "border-amber-200",
      icon: <WifiOff className="w-3 h-3" />,
      dot: "bg-amber-600",
    },
    checking: {
      bg: "bg-slate-100",
      text: "text-slate-600",
      border: "border-slate-200",
      icon: <Loader2 className="w-3 h-3 animate-spin" />,
      dot: "bg-slate-500",
    },
  };

  const config = statusConfig[state.status];

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all duration-200 ${config.bg} ${config.text} ${config.border}`}
      title={
        state.fellBackToOffline
          ? "Network request failed — automatically switched to local OCR and rules engine"
          : state.status === "offline"
            ? "Device offline — using local Tesseract OCR and Legal Metrology rules"
            : "Connected to server — using Gemini Vision OCR"
      }
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${config.dot} ${state.status === "online" ? "" : "animate-pulse"}`}
      />
      <span className="hidden sm:inline-flex">{config.icon}</span>
      <span className="truncate max-w-[180px] sm:max-w-none">{state.label}</span>
    </div>
  );
}
