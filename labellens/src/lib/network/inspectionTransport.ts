/**
 * inspectionTransport.ts — Automatic Connectivity & Transport Resolver
 *
 * Seamlessly routes extraction scans to:
 *   • Online Engine  — when backend is reachable
 *   • Local Offline Engine — when navigator is offline, network errors, or timeout
 *
 * Zero manual mode toggle required. Passive status pill keeps the inspector informed.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type ConnectivityStatus = "online" | "offline" | "checking";

export interface TransportState {
  /** Current resolved connectivity status */
  status: ConnectivityStatus;
  /** Human-readable label for the status pill */
  label: string;
  /** Whether the last online extraction attempt failed and we fell back */
  fellBackToOffline: boolean;
  /** Timestamp of last successful connectivity check */
  lastCheckedAt: number | null;
}

type Listener = (state: TransportState) => void;

// ─── Constants ────────────────────────────────────────────────────────────────

/** Lightweight health-check timeout — if the backend doesn't answer in 4s, treat as offline */
const HEALTH_CHECK_TIMEOUT_MS = 4_000;

/** How often to re-probe connectivity when status is "offline" */
const RECHECK_INTERVAL_MS = 15_000;

/** Endpoint hit for lightweight connectivity probing (HEAD /api/health or the extract route) */
const HEALTH_ENDPOINT = "/api/extract-direct";

// ─── State Singleton ──────────────────────────────────────────────────────────

let currentState: TransportState = {
  status: typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "online",
  label: typeof navigator !== "undefined" && !navigator.onLine
    ? "Auto-Offline: Local OCR & Rules Active"
    : "Online",
  fellBackToOffline: false,
  lastCheckedAt: null,
};

const listeners = new Set<Listener>();
let recheckTimer: ReturnType<typeof setInterval> | null = null;

function emit() {
  listeners.forEach((fn) => {
    try { fn(currentState); } catch {}
  });
}

function setOnline() {
  currentState = {
    status: "online",
    label: "Online",
    fellBackToOffline: false,
    lastCheckedAt: Date.now(),
  };
  emit();
}

function setOffline(fellBack = false) {
  currentState = {
    status: "offline",
    label: "Auto-Offline: Local OCR & Rules Active",
    fellBackToOffline: fellBack,
    lastCheckedAt: Date.now(),
  };
  emit();
}

function setChecking() {
  currentState = { ...currentState, status: "checking" };
  emit();
}

// ─── Active Connectivity Probe ────────────────────────────────────────────────

/**
 * Sends a lightweight HEAD request to the backend.
 * Returns true if the server responds within the timeout, false otherwise.
 */
export async function probeConnectivity(): Promise<boolean> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_CHECK_TIMEOUT_MS);

    const res = await fetch(HEALTH_ENDPOINT, {
      method: "HEAD",
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    // A 405 (Method Not Allowed) or 200 means the server is alive
    return res.status < 500;
  } catch {
    return false;
  }
}

/**
 * Performs a full connectivity check and updates state accordingly.
 */
export async function checkConnectivity(): Promise<ConnectivityStatus> {
  setChecking();
  const reachable = await probeConnectivity();
  if (reachable) {
    setOnline();
    return "online";
  } else {
    setOffline(false);
    return "offline";
  }
}

// ─── Browser Event Listeners ──────────────────────────────────────────────────

function setupBrowserListeners() {
  if (typeof window === "undefined") return;

  window.addEventListener("online", () => {
    // Browser came online — verify with active probe
    checkConnectivity();
  });

  window.addEventListener("offline", () => {
    setOffline(false);
  });

  // Initial probe on first load
  checkConnectivity();

  // Periodic re-check when offline
  if (!recheckTimer) {
    recheckTimer = setInterval(() => {
      if (currentState.status === "offline") {
        checkConnectivity();
      }
    }, RECHECK_INTERVAL_MS);
  }
}

// Auto-setup on module load in the browser
if (typeof window !== "undefined") {
  // Defer to allow React hydration to complete first
  if (document.readyState === "complete") {
    setupBrowserListeners();
  } else {
    window.addEventListener("load", setupBrowserListeners, { once: true });
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Subscribe to transport state changes. Returns an unsubscribe function. */
export function subscribeTransport(listener: Listener): () => void {
  listeners.add(listener);
  // Immediately emit current state
  listener(currentState);
  return () => { listeners.delete(listener); };
}

/** Get the current transport state snapshot. */
export function getTransportState(): TransportState {
  return { ...currentState };
}

/** Check if we should use local/offline extraction. */
export function isOffline(): boolean {
  return currentState.status === "offline";
}

// ─── Transport-Aware Fetch Wrapper ────────────────────────────────────────────

/**
 * Wraps a network request with automatic offline fallback.
 * If the fetch fails or times out, marks state as offline and throws
 * a typed error so the caller can invoke the local offline engine.
 */
export class OfflineFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineFallbackError";
  }
}

/**
 * transportFetch — fetch with automatic timeout and offline-fallback.
 * On network failure / timeout, sets global state to offline and throws
 * OfflineFallbackError so callers can seamlessly switch to local OCR.
 */
export async function transportFetch(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 12_000, ...fetchOpts } = options;

  // Fast-path: if already known offline, don't even try
  if (isOffline() && currentState.fellBackToOffline) {
    throw new OfflineFallbackError("Device is offline — routing to local engine.");
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setOffline(true);
    throw new OfflineFallbackError("Device is offline — routing to local engine.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { ...fetchOpts, signal: controller.signal });
    clearTimeout(timer);

    if (res.status >= 500) {
      setOffline(true);
      throw new OfflineFallbackError(`Backend error (${res.status}) — falling back to local engine.`);
    }

    // Success — confirm online
    if (currentState.status !== "online") setOnline();
    return res;
  } catch (err: any) {
    clearTimeout(timer);

    if (err instanceof OfflineFallbackError) throw err;

    // Network error or AbortError (timeout)
    setOffline(true);
    throw new OfflineFallbackError(
      err.name === "AbortError"
        ? "Request timed out — falling back to local OCR engine."
        : `Network error — falling back to local OCR engine. (${err.message})`
    );
  }
}

