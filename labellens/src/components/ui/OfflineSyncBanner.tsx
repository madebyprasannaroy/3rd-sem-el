"use client";

/**
 * OfflineSyncBanner.tsx — Shows pending offline inspections count
 * and auto-syncs when connectivity returns.
 */

import { useEffect, useState, useCallback } from "react";
import { CloudOff, CloudUpload, Loader2, CheckCircle2 } from "lucide-react";
import { subscribeTransport, type TransportState } from "@/lib/network/inspectionTransport";
import {
  listUnsyncedInspections,
  updateOfflineInspection,
  dequeueFromSync,
  type OfflineInspectionRecord,
} from "@/lib/offline/offlineInspectionStore";

export default function OfflineSyncBanner() {
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const [transport, setTransport] = useState<TransportState | null>(null);

  // Count unsynced inspections
  const refreshCount = useCallback(async () => {
    try {
      const unsynced = await listUnsyncedInspections();
      setUnsyncedCount(unsynced.length);
    } catch {
      // IndexedDB not available
    }
  }, []);

  // Listen for connectivity changes
  useEffect(() => {
    const unsub = subscribeTransport((state) => {
      setTransport(state);
    });
    refreshCount();
    return unsub;
  }, [refreshCount]);

  // Auto-sync when back online
  useEffect(() => {
    if (transport?.status === "online" && unsyncedCount > 0 && !syncing) {
      syncPending();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport?.status, unsyncedCount]);

  async function syncPending() {
    if (syncing) return;
    setSyncing(true);

    try {
      const unsynced = await listUnsyncedInspections();

      for (const record of unsynced) {
        try {
          // Send to backend
          const res = await fetch("/api/extract-direct", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              images: [],  // Photos were already captured; server will note offline origin
              title: record.title,
              scanType: record.scanType,
              offlineSync: true,
              offlineRecord: {
                id: record.id,
                fields: record.fields,
                legalMetrologyReport: record.legalMetrologyReport,
                extractionSource: record.extractionSource,
                rawOcrText: record.rawOcrText,
                createdAt: record.createdAt,
                notes: record.notes,
              },
            }),
          });

          if (res.ok) {
            await updateOfflineInspection(record.id, { synced: true, status: "pending_sync" });
            await dequeueFromSync(record.id);
          }
        } catch {
          // Individual sync failure — will retry next time
          break;
        }
      }

      setLastSynced(new Date().toLocaleTimeString());
    } catch {
      // Sync batch failure
    } finally {
      setSyncing(false);
      refreshCount();
    }
  }

  // Don't show if nothing to sync
  if (unsyncedCount === 0 && !lastSynced) return null;

  return (
    <div
      className={`rounded-xl border p-3 flex items-center justify-between gap-3 text-xs font-bold transition-all ${
        unsyncedCount > 0
          ? "bg-amber-900/30 border-amber-700/50 text-amber-300"
          : "bg-emerald-900/30 border-emerald-700/50 text-emerald-300"
      }`}
    >
      <div className="flex items-center gap-2">
        {syncing ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : unsyncedCount > 0 ? (
          <CloudOff className="w-4 h-4" />
        ) : (
          <CheckCircle2 className="w-4 h-4" />
        )}
        <span>
          {syncing
            ? "Syncing offline inspections to server..."
            : unsyncedCount > 0
              ? `${unsyncedCount} offline inspection${unsyncedCount > 1 ? "s" : ""} pending sync`
              : `All synced${lastSynced ? ` (${lastSynced})` : ""}`}
        </span>
      </div>

      {unsyncedCount > 0 && transport?.status === "online" && !syncing && (
        <button
          type="button"
          onClick={syncPending}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-600/30 hover:bg-amber-600/50 text-amber-200 border border-amber-600/40 transition-colors"
        >
          <CloudUpload className="w-3.5 h-3.5" />
          <span>Sync Now</span>
        </button>
      )}
    </div>
  );
}

