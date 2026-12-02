"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { subscribeUserChanges } from "@/services/sync";

export function useSyncedQuery<T>(userId: string, initial: T, load: () => Promise<T>) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true, running = false, pending = false;
    const refresh = async () => {
      if (running) { pending = true; return; }
      running = true;
      do {
        pending = false;
        try {
          if (!navigator.onLine) throw new Error("offline");
          const next = await load();
          if (active) { setData(next); setError(null); }
        } catch (error) {
          if (active) setError(error instanceof Error ? error.message : "Connection interrupted. Showing last loaded data; retrying automatically.");
        }
      } while (pending && active);
      running = false;
    };
    let unsubscribe = () => {};
    let stopAuth = () => {};
    try {
      const client = supabaseBrowser();
      const { data: auth } = client.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT" || (session && session.user.id !== userId)) window.location.replace("/login");
      });
      stopAuth = () => auth.subscription.unsubscribe();
      unsubscribe = subscribeUserChanges(client, userId, () => { void refresh(); }, () => {
        if (active) setError("Live connection interrupted. Checking for updates automatically.");
      });
    } catch { setError("Supabase is not configured. Check the server environment and restart."); }
    const offline = () => setError("Offline. Showing last loaded data; changes cannot be saved until reconnected.");
    const onRefresh = () => { void refresh(); };
    window.addEventListener("online", onRefresh);
    window.addEventListener("offline", offline);
    window.addEventListener("focus", onRefresh);
    // Recovery for missed events (including hard deletes) and expiring signed URLs.
    const timer = window.setInterval(onRefresh, 15000);
    void refresh();
    return () => {
      active = false; unsubscribe(); stopAuth(); window.clearInterval(timer);
      window.removeEventListener("online", onRefresh); window.removeEventListener("offline", offline); window.removeEventListener("focus", onRefresh);
    };
  }, [userId, load]);
  return { data, error };
}
