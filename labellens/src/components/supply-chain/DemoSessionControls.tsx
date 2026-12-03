"use client";

import { useEffect, useRef, useState } from "react";
import type { Role } from "@/core/roles";
import type { DemoRun } from "@/lib/demoSession";
import { supabaseBrowser } from "@/lib/supabaseBrowser";
import { jsonRequest, postJson, requestId } from "@/components/customer/api";

export function useDemoSession() {
  const [session, setSession] = useState<DemoRun>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef<DemoRun>();
  const wake = useRef<() => void>(() => {});

  function accept(next: DemoRun) {
    if (latest.current && next.revision < latest.current.revision) return;
    latest.current = next;
    setSession(next);
  }

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    let pending = false;

    async function refresh() {
      if (loading) {
        pending = true;
        return;
      }
      loading = true;
      try {
        do {
          pending = false;
          const query = latest.current ? "?revision=" + latest.current.revision : "";
          const result = await jsonRequest<DemoRun | { unchanged: true }>("/api/demo/session" + query, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          if ("active" in result) accept(result);
          setError("");
        } while (pending && !controller.signal.aborted);
      } catch {
        if (!controller.signal.aborted) setError("Shared demo unavailable. Check Supabase connectivity and migration 0010.");
      } finally {
        loading = false;
      }
    }

    const check = () => { void refresh(); };
    wake.current = check;
    const timer = window.setInterval(check, 2000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    let unsubscribe = () => {};
    try {
      const client = supabaseBrowser();
      const channel = client.channel("demo-session-" + requestId())
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "demo_session_signal" }, check)
        .subscribe(status => { if (status === "SUBSCRIBED") check(); });
      unsubscribe = () => { void client.removeChannel(channel).catch(() => {}); };
    } catch { /* Polling also covers connections without Realtime. */ }
    check();

    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      unsubscribe();
      wake.current = () => {};
    };
  }, []);

  async function change(action: "start" | "regenerate" | "end") {
    if (!latest.current || busy) return;
    setBusy(true);
    try {
      accept(await postJson<DemoRun>("/api/demo/session", { action, revision: latest.current.revision }));
      setError("");
    } catch (failure) {
      setError((failure as Error).message);
      wake.current();
    } finally {
      setBusy(false);
    }
  }

  return { session, busy, error, change };
}

export function DemoSessionControls({ role, state }: {
  role: Role; state: ReturnType<typeof useDemoSession>;
}) {
  const { session, busy, error, change } = state;
  return <section className="chain-console" aria-label="Shared demo session">
    <div className="chain-heading">
      <div>
        <h2>Shared Demo Mode</h2>
        <p role="status">{session?.active ? "Simulation active" : session ? "Simulation ended" : "Checking simulation status"}</p>
      </div>
      {role !== "customer" && <div className="chain-actions">
        {session?.active ? <>
          <button disabled={busy} onClick={() => void change("regenerate")}>Regenerate New Random Run</button>
          <button disabled={busy} onClick={() => void change("end")}>End Simulation</button>
        </> : <button disabled={busy || !session} onClick={() => void change("start")}>Start Demo Mode</button>}
      </div>}
    </div>
    {error && <p role="alert">{error}</p>}
    {session?.active && <>
      <p>Run <code>{session.runId}</code></p>
      <h3>Products ({session.products.length})</h3>
      <ul>{session.products.map(product => <li key={product}>{product}</li>)}</ul>
      <details open={role === "inspector"}>
        <summary>Simulated complaints ({session.complaints.length})</summary>
        <ul>{session.complaints.map(complaint => <li key={complaint.id}>
          {complaint.issue} · {complaint.batch} · {complaint.city}, {complaint.state}
        </li>)}</ul>
      </details>
    </>}
  </section>;
}
