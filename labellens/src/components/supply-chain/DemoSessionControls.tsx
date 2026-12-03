"use client";

import { useEffect, useRef, useState } from "react";
import type { Role } from "@/core/roles";
import type { DemoRun } from "@/lib/demoSession";
import type { DemoRunConfig } from "@/lib/demoSession";
import { STATES } from "@/core/customer/types";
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

  async function change(action: "start" | "regenerate" | "end", config?: DemoRunConfig) {
    if (!latest.current || busy) return;
    setBusy(true);
    try {
      accept(await postJson<DemoRun>("/api/demo/session", { action, revision: latest.current.revision, ...(config ? { config } : {}) }));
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

const presets = [
  { name: "Millet crackers", category: "Packaged Food" },
  { name: "Mango nectar", category: "Beverages" },
  { name: "Roasted peanuts", category: "Packaged Food" },
  { name: "Coconut water", category: "Beverages" },
  { name: "Ginger biscuits", category: "Packaged Food" },
  { name: "Cardamom tea", category: "Beverages" },
];

export function DemoSessionControls({ role, state }: {
  role: Role; state: ReturnType<typeof useDemoSession>;
}) {
  const { session, busy, error, change } = state;
  const [count, setCount] = useState(3);
  const [products, setProducts] = useState(presets);
  const disabled = busy || !session;
  return <section className="chain-console" aria-label="Shared demo session">
    <div className="chain-heading">
      <div>
        <h2>Shared Demo Mode</h2>
        <p role="status">{session?.active ? "Simulation active" : session ? "Simulation ended" : "Checking simulation status"}</p>
      </div>
      {role !== "customer" && <div className="chain-actions">
        {session?.active ? <>
          <button disabled={disabled} onClick={() => void change("regenerate")}>Regenerate New Random Run</button>
          <button disabled={disabled} onClick={() => void change("end")}>End Simulation</button>
        </> : <button disabled={disabled} onClick={() => void change("start")}>Start Demo Mode</button>}
      </div>}
    </div>
    {role === "manufacturer" && <details className="demo-config">
      <summary>Configure demo products</summary>
      <form onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const authorizedStates = form.getAll("destination").map(String);
        if (!authorizedStates.length) {
          event.currentTarget.querySelector<HTMLInputElement>("[name=destination]")?.focus();
          return;
        }
        void change(session?.active ? "regenerate" : "start", {
          products: products.slice(0, count),
          batchesPerProduct: Number(form.get("batches")),
          unitsPerBatch: Number(form.get("units")),
          originPlant: String(form.get("origin")),
          authorizedStates,
        });
      }}>
        <fieldset className="demo-config-grid" disabled={disabled}>
          <label>Number of products<select value={count} onChange={e => setCount(Number(e.target.value))}>
            {presets.map((_,i) => <option key={i+1}>{i+1}</option>)}
          </select></label>
          <label>Batches per product<input name="batches" required type="number" min={1} max={10} defaultValue={5}/></label>
          <label>Units per batch<input name="units" required type="number" min={50} max={100} defaultValue={75}/></label>
          <label>Origin plant<input name="origin" required minLength={2} maxLength={160} defaultValue="Peenya Plant, Bengaluru, Karnataka"/></label>
          {products.slice(0,count).map((product,index) => <div className="demo-product-config" key={index}>
            {(["name","category"] as const).map(key => <label key={key}>{key === "name" ? `Product ${index+1} name` : "Category"}
              <input required minLength={2} maxLength={key === "name" ? 120 : 80} value={product[key]}
                onChange={e => setProducts(current => current.map((item,i) => i === index ? {...item,[key]:e.target.value} : item))}/>
            </label>)}
          </div>)}
          <fieldset className="demo-destinations"><legend>Authorized destination states (select at least one)</legend>
            {STATES.map(name => <label key={name}><input name="destination" value={name} type="checkbox"
              defaultChecked={name === "Karnataka" || name === "Maharashtra"}
              onChange={e => {
                const group = Array.from(e.currentTarget.form?.querySelectorAll<HTMLInputElement>("[name=destination]") ?? []);
                group[0]?.setCustomValidity(group.some(input => input.checked) ? "" : "Select at least one destination.");
              }}/>{name}</label>)}
          </fieldset>
          <div><button type="submit">Generate Demo Products &amp; Batches</button></div>
        </fieldset>
      </form>
    </details>}
    {error && <p role="alert">{error}</p>}
    {session?.active && <>
      <p>Run <code>{session.runId}</code></p>
      <h3>Products ({session.products.length})</h3>
      <ul>{session.products.map((product,index) => <li key={index}>{product.name} · {product.category}</li>)}</ul>
    </>}
  </section>;
}
