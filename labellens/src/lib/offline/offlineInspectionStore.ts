/**
 * offlineInspectionStore.ts — IndexedDB Local Persistence for Offline Inspections
 *
 * Stores complete offline inspection records (OCR results, legal metrology
 * findings, photos, manual corrections) in IndexedDB so they survive
 * refresh/power-loss and can be synced when connectivity returns.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

import type { LegalMetrologyReport } from "@/core/rules/legalMetrologyOffline";

export interface OfflineInspectionRecord {
  ownerId?: string;
  serverId?: string;
  requestId?: string;
  /** Locally generated scan ID */
  id: string;
  /** Product title / name */
  title: string;
  /** Scan classification */
  scanType: "product" | "draft_label";
  /** Scan status */
  status: "needs_review" | "reviewed" | "completed" | "pending_sync";
  /** ISO 8601 timestamp of creation */
  createdAt: string;
  /** ISO 8601 timestamp of last update */
  updatedAt: string;
  /** Source of extraction: "offline_tesseract" | "online_gemini" */
  extractionSource: "offline_tesseract" | "online_gemini";
  /** Extracted fields from OCR */
  fields: {
    key: string;
    value: string | null;
    unit?: string | null;
    confidence: number;
    status: string;
    panel_source: string;
    bounding_box?: [number,number,number,number];
    /** Inspector-corrected value (if any) */
    correctedValue?: string;
    /** Whether this field has been manually reviewed */
    reviewed?: boolean;
  }[];
  /** Raw OCR text (for debugging / auditing) */
  rawOcrText?: string;
  /** Legal Metrology verification report */
  legalMetrologyReport?: LegalMetrologyReport;
  /** Anti-counterfeit assessment (if any) */
  antiCounterfeit?: any;
  /** Photo data URLs (stored in separate object store for efficiency) */
  photoKeys?: string[];
  /** Whether this record has been synced to the server */
  synced: boolean;
  /** City / location of scan */
  scanCity?: string;
  /** Structured geoLocation metadata */
  geoLocation?: { city?: string; state?: string; lat?: number; lng?: number };
  /** Manual barcode entry */
  manualBarcode?: string;
  /** Manual batch number entry */
  manualBatch?: string;
  /** Inspector notes */
  notes?: string;
}

// ─── Database Setup ───────────────────────────────────────────────────────────

const DB_NAME = "labellens_offline_inspections";
const DB_VERSION = 3;
const INSPECTION_STORE = "inspections";
const PHOTO_STORE = "inspection_photos";
const SYNC_QUEUE_STORE = "sync_queue";

export function openOfflineDatabase(): Promise<IDBDatabase> {
  if (typeof window === "undefined" || !window.indexedDB) {
    return Promise.reject(new Error("IndexedDB not available"));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;

      if (!db.objectStoreNames.contains("captures")) db.createObjectStore("captures", { keyPath: "key" });

      // Inspections store
      if (!db.objectStoreNames.contains(INSPECTION_STORE)) {
        const store = db.createObjectStore(INSPECTION_STORE, { keyPath: "id" });
        store.createIndex("by_status", "status", { unique: false });
        store.createIndex("by_synced", "synced", { unique: false });
        store.createIndex("by_createdAt", "createdAt", { unique: false });
      }

      // Photos store (separated for large blob storage)
      if (!db.objectStoreNames.contains(PHOTO_STORE)) {
        db.createObjectStore(PHOTO_STORE, { keyPath: "id" });
      }

      // Sync queue for pending uploads
      if (!db.objectStoreNames.contains(SYNC_QUEUE_STORE)) {
        const syncStore = db.createObjectStore(SYNC_QUEUE_STORE, { keyPath: "id" });
        syncStore.createIndex("by_priority", "priority", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// ─── CRUD Operations ──────────────────────────────────────────────────────────

/** Save an offline inspection record */
export async function saveOfflineInspection(record: OfflineInspectionRecord): Promise<void> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(INSPECTION_STORE, "readwrite");
    tx.objectStore(INSPECTION_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Get a single offline inspection by ID */
export async function getOfflineInspection(id: string): Promise<OfflineInspectionRecord | null> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(INSPECTION_STORE, "readonly");
    const req = tx.objectStore(INSPECTION_STORE).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/** List all offline inspections, newest first */
export async function listOfflineInspections(): Promise<OfflineInspectionRecord[]> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(INSPECTION_STORE, "readonly");
    const req = tx.objectStore(INSPECTION_STORE).index("by_createdAt").openCursor(null, "prev");
    const results: OfflineInspectionRecord[] = [];

    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        results.push(cursor.value);
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

/** List only unsynced inspections (pending upload) without illegal boolean IDBKeyRange */
export async function listUnsyncedInspections(ownerId?: string): Promise<OfflineInspectionRecord[]> {
  const all = await listOfflineInspections();
  return all.filter((rec) => !rec.synced && Boolean(ownerId) && rec.ownerId === ownerId);
}

/** Update specific fields of an inspection */
export async function updateOfflineInspection(
  id: string,
  updates: Partial<OfflineInspectionRecord>
): Promise<void> {
  const existing = await getOfflineInspection(id);
  if (!existing) throw new Error(`Inspection ${id} not found`);

  const updated: OfflineInspectionRecord = {
    ...existing,
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  await saveOfflineInspection(updated);
}

/** Delete an offline inspection */
export async function deleteOfflineInspection(id: string): Promise<void> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([INSPECTION_STORE, PHOTO_STORE], "readwrite");
    tx.objectStore(INSPECTION_STORE).delete(id);
    // Also delete associated photos
    tx.objectStore(PHOTO_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ─── Photo Storage ────────────────────────────────────────────────────────────

/** Save photos for an inspection */
export async function saveInspectionPhotos(
  inspectionId: string,
  photos: { panel: string; dataUrl: string }[]
): Promise<void> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, "readwrite");
    tx.objectStore(PHOTO_STORE).put({ id: inspectionId, photos, savedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Retrieve photos for an inspection */
export async function getInspectionPhotos(
  inspectionId: string
): Promise<{ panel: string; dataUrl: string }[] | null> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, "readonly");
    const req = tx.objectStore(PHOTO_STORE).get(inspectionId);
    req.onsuccess = () => resolve(req.result?.photos || null);
    req.onerror = () => reject(req.error);
  });
}

// ─── Sync Queue ───────────────────────────────────────────────────────────────

/** Mark an inspection as needing sync */
export async function enqueueForSync(inspectionId: string): Promise<void> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_QUEUE_STORE, "readwrite");
    tx.objectStore(SYNC_QUEUE_STORE).put({
      id: inspectionId,
      enqueuedAt: Date.now(),
      priority: 1,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Get all items pending sync */
export async function getSyncQueue(): Promise<string[]> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_QUEUE_STORE, "readonly");
    const req = tx.objectStore(SYNC_QUEUE_STORE).getAll();
    req.onsuccess = () => resolve((req.result || []).map((r: any) => r.id));
    req.onerror = () => reject(req.error);
  });
}

/** Remove an item from the sync queue after successful upload */
export async function dequeueFromSync(inspectionId: string): Promise<void> {
  const db = await openOfflineDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SYNC_QUEUE_STORE, "readwrite");
    tx.objectStore(SYNC_QUEUE_STORE).delete(inspectionId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ─── Count Helpers ────────────────────────────────────────────────────────────

/** Count offline inspections by status */
export async function countInspections(): Promise<{
  total: number;
  pendingSync: number;
  reviewed: number;
}> {
  const all = await listOfflineInspections();
  return {
    total: all.length,
    pendingSync: all.filter((r) => !r.synced).length,
    reviewed: all.filter((r) => r.status === "reviewed" || r.status === "completed").length,
  };
}

