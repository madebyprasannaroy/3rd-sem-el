import { NextResponse } from "next/server";
import { z } from "zod";
import { STATES } from "@/core/customer/types";
import { ApiError, domainApi, requireData } from "@/lib/domainApi";
import { generateDemoRun, serializeDemoRun } from "@/lib/demoSessionServer";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  return domainApi(["inspector", "manufacturer", "customer"], async ({ db }) => {
    const known = new URL(request.url).searchParams.get("revision");
    const signal = requireData(await db.from("demo_session_signal").select("revision").single());
    if (known === String(signal?.revision)) return NextResponse.json({ unchanged: true }, { headers });

    const row = requireData(await db.from("demo_session").select("*").single());
    if (!row) throw new ApiError("Shared demo session is unavailable.", 503);
    return NextResponse.json(serializeDemoRun(row), { headers });
  });
}

const change = z.object({
  action: z.enum(["start", "regenerate", "end"]),
  revision: z.number().int().nonnegative(),
  config: z.object({
    products: z.array(z.object({name:z.string().trim().min(2).max(120),category:z.string().trim().min(2).max(80)}).strict()).min(1).max(6),
    batchesPerProduct:z.number().int().min(1).max(10), unitsPerBatch:z.number().int().min(50).max(100),
    originPlant:z.string().trim().min(2).max(160), authorizedStates:z.array(z.enum(STATES)).min(1).max(36),
  }).strict().optional(),
}).strict();

export async function POST(request: Request) {
  return domainApi(["inspector", "manufacturer"], async ({ db }) => {
    const input = change.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new ApiError("Invalid demo session action.");
    const { action, revision } = input.data;
    const row = requireData(await db.rpc("ll_change_demo_session", {
      p_action: action, p_revision: revision, p_run: action === "end" ? null : generateDemoRun(input.data.config),
    }));
    if (!row) throw new ApiError("Shared demo session is unavailable.", 503);
    return NextResponse.json(serializeDemoRun(row), { headers });
  });
}

const report = z.object({
  runId: z.string().uuid(), id: z.string().uuid(), requestId: z.string().uuid(),
  state: z.enum(STATES), city: z.string().trim().min(2).max(160),
}).strict();

export async function PUT(request: Request) {
  return domainApi(["customer"], async ({ db }) => {
    const input = report.safeParse(await request.json().catch(() => null));
    if (!input.success) throw new ApiError("Enter the scan location.");
    const { runId, id, requestId, state, city } = input.data;
    const receipt = requireData(await db.rpc("ll_report_demo_stock", {
      p_run: runId, p_id: id, p_request: requestId, p_state: state, p_city: city,
    }));
    return NextResponse.json({ id: receipt }, { headers });
  });
}
