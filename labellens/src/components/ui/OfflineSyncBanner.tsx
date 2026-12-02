"use client";

/**
 * OfflineSyncBanner.tsx — Shows pending offline inspections count
 * and auto-syncs full inspection records (fields, photos, reports, anti-counterfeit) when online.
 */

import { useEffect, useState, useCallback } from "react";
import { CloudOff, CloudUpload, Loader2, CheckCircle2 } from "lucide-react";
import { subscribeTransport, type TransportState } from "@/lib/network/inspectionTransport";
import {
  listUnsyncedInspections,
  updateOfflineInspection,
  dequeueFromSync,
  getInspectionPhotos,
} from "@/lib/offline/offlineInspectionStore";

export default function OfflineSyncBanner({userId}:{userId?:string}) {
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [transport, setTransport] = useState<TransportState | null>(null);

  const refreshCount = useCallback(async () => {
    try {
      const unsynced = await listUnsyncedInspections(userId);
      setUnsyncedCount(unsynced.length);
    } catch {
      // IndexedDB not available
    }
  }, [userId]);

  useEffect(() => {
    const unsub = subscribeTransport((state) => {
      setTransport(state);
    });
    refreshCount();
    return unsub;
  }, [refreshCount]);

  useEffect(() => {
    if (transport?.status === "online" && unsyncedCount > 0 && !syncing) {
      syncPending();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport?.status, unsyncedCount]);

  async function syncPending() {
    if (syncing) return;
    setSyncing(true);
    setSyncError(null);

    try {
      const unsynced = await listUnsyncedInspections(userId);

      for (const record of unsynced) {
        try {
          const storedPhotos = await getInspectionPhotos(record.id).catch(() => null);
          const photoPayloads = (storedPhotos || [])
            .filter((p) => p.dataUrl && p.dataUrl.includes(","))
            .map((p) => {
              const header = p.dataUrl.split(",")[0] || "";
              const mimeMatch = header.match(/data:([^;]+);base64/i);
              return {
                panel: p.panel || "full_pack",
                base64: p.dataUrl.split(",")[1] || "",
                mimeType: mimeMatch?.[1] || "image/jpeg",
              };
            });

          const geoLocation =
            record.geoLocation || (record.scanCity ? { city: record.scanCity } : undefined);

          const res = await fetch("/api/extract-direct", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              images: photoPayloads,
              title: record.title,
              requestId: record.requestId,
              scanType: record.scanType,
              barcode: record.manualBarcode || undefined,
              batchNumber: record.manualBatch || undefined,
              geoLocation,
              offlineSync: true,
              offlineRecord: {
                id: record.id,
                fields: record.fields,
                legalMetrologyReport: record.legalMetrologyReport,
                antiCounterfeit: record.antiCounterfeit,
                extractionSource: record.extractionSource,
                rawOcrText: record.rawOcrText,
                geoLocation,
                createdAt: record.createdAt,
                notes: record.notes,
              },
            }),
          });

          if (res.ok) {
            const reply=await res.json();
            if(reply.persistence_warnings?.length){setSyncError("Some evidence is still saved only on this device. Retry synchronization.");break;}
            await updateOfflineInspection(record.id, {
              serverId: reply.scan_id,
              synced: true,
              status: "needs_review",
            });
            await dequeueFromSync(record.id);
          } else {
            const errBody = await res.json().catch(() => null);
            setSyncError(errBody?.error || `Sync failed (${res.status})`);
            break;
          }
        } catch (err: any) {
          setSyncError(err?.message || "Offline sync interrupted");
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

  if (unsyncedCount === 0 && !lastSynced && !syncError) return null;

  return (
    <div
      className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs font-semibold shadow-sm transition-all duration-200 ${
        syncError
          ? "bg-rose-50 border-rose-200 text-rose-800"
          : unsyncedCount > 0
            ? "bg-amber-50 border-amber-200 text-amber-800"
            : "bg-emerald-50 border-emerald-200 text-emerald-800"
      }`}
    >
      <div className="flex items-center gap-2">
        {syncing ? (
          <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
        ) : unsyncedCount > 0 ? (
          <CloudOff className="w-4 h-4 text-amber-600" />
        ) : (
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
        )}
        <span>
          {syncing
            ? "Syncing offline inspections to server..."
            : syncError
              ? `Pending sync (${unsyncedCount}): ${syncError}`
              : unsyncedCount > 0
                ? `${unsyncedCount} offline inspection${unsyncedCount > 1 ? "s" : ""} pending sync`
                : `All offline inspections synced${lastSynced ? ` (${lastSynced})` : ""}`}
        </span>
      </div>

      {unsyncedCount > 0 && transport?.status === "online" && !syncing && (
        <button
          type="button"
          onClick={syncPending}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-sm transition-colors"
        >
          <CloudUpload className="w-3.5 h-3.5" />
          <span>Sync Now</span>
        </button>
      )}
    </div>
  );
}
