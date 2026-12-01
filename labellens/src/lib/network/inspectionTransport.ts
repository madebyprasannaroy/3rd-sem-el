/**
 * inspectionTransport.ts — Automatic Connectivity & Transport Resolver
 *
 * Seamlessly routes extraction scans to:
 *   • Online Engine  — when backend is reachable
 *   • Local Offline Engine — when navigator is offline, network errors, timeout, or 502/503/504 gateway outages
 *
 * HTTP 4xx and 500 application/API errors are returned normally so callers
 * can surface real validation, auth, or API-key failures instead of masking them as offline.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type ConnectivityStatus = "online" | "offline" | "checking";

export interface TransportState {
  status: ConnectivityStatus;
  label: string;
  fellBackToOffline: boolean;
  lastCheckedAt: number | null;
}

type Listener = (state: TransportState) => void;

// ─── Constants ────────────────────────────────────────────────────────────────

const HEALTH_CHECK_TIMEOUT_MS = 8_000;
const RECHECK_INTERVAL_MS = 15_000;
const HEALTH_ENDPOINT = "/api/health";

// ─── State Singleton ──────────────────────────────────────────────────────────

let currentState: TransportState = {
  status: typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "online",
  label:
    typeof navigator !== "undefined" && !navigator.onLine
      ? "Auto-Offline: Local OCR & Rules Active"
      : "Online",
  fellBackToOffline: false,
  lastCheckedAt: null,
};

const listeners = new Set<Listener>();
let recheckTimer: ReturnType<typeof setInterval> | null = null;

function emit() {
  listeners.forEach((fn) => {
    try {
      fn(currentState);
    } catch {}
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
    // Any non-gateway response (200, 405, etc.) confirms the backend is reachable
    return res.status !== 502 && res.status !== 503 && res.status !== 504;
  } catch {
    return false;
  }
}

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
    checkConnectivity();
  });

  window.addEventListener("offline", () => {
    setOffline(false);
  });

  checkConnectivity();

  if (!recheckTimer) {
    recheckTimer = setInterval(() => {
      if (currentState.status === "offline") {
        checkConnectivity();
      }
    }, RECHECK_INTERVAL_MS);
  }
}

if (typeof window !== "undefined") {
  if (document.readyState === "complete") {
    setupBrowserListeners();
  } else {
    window.addEventListener("load", setupBrowserListeners, { once: true });
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function subscribeTransport(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentState);
  return () => {
    listeners.delete(listener);
  };
}

export function getTransportState(): TransportState {
  return { ...currentState };
}

export function isOffline(): boolean {
  return currentState.status === "offline";
}

// ─── Transport-Aware Fetch Wrapper ────────────────────────────────────────────

export type OfflineFallbackReason = "network_offline" | "timeout" | "gateway_unavailable";

export class OfflineFallbackError extends Error {
  reason: OfflineFallbackReason;
  constructor(message: string, reason: OfflineFallbackReason = "network_offline") {
    super(message);
    this.name = "OfflineFallbackError";
    this.reason = reason;
  }
}

/**
 * transportFetch — fetch with automatic timeout and offline-fallback classification.
 * Only sets reason="network_offline" when navigator.onLine is false or the health probe confirms
 * the network/backend is unreachable. Timeouts and 502/503/504 gateway errors surface distinct reasons
 * so online users can retry or explicitly choose offline OCR instead of silently switching.
 */
export async function transportFetch(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 12_000, ...fetchOpts } = options;

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setOffline(true);
    throw new OfflineFallbackError(
      "Device is offline — routing to local engine.",
      "network_offline"
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { ...fetchOpts, signal: controller.signal });
    clearTimeout(timer);

    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new OfflineFallbackError(
        `Backend gateway unavailable (${res.status}).`,
        "gateway_unavailable"
      );
    }

    // Any HTTP response over the network confirms the device is online
    if (currentState.status !== "online") {
      setOnline();
    }
    return res;
  } catch (err: any) {
    clearTimeout(timer);

    if (err instanceof OfflineFallbackError) throw err;

    if (err?.name === "AbortError") {
      throw new OfflineFallbackError(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        "timeout"
      );
    }

    // Verify with lightweight health endpoint whether connectivity was actually lost
    const healthReachable = await probeConnectivity().catch(() => false);
    if (!healthReachable) {
      setOffline(true);
      throw new OfflineFallbackError(
        `Network disconnected — routing to local OCR engine. (${err?.message || "Connection failed"})`,
        "network_offline"
      );
    }

    throw new OfflineFallbackError(
      `Upload or server connection interrupted while online. (${err?.message || "Connection reset"})`,
      "gateway_unavailable"
    );
  }
}
