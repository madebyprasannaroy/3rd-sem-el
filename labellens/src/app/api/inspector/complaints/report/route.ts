import { NextResponse } from "next/server";
import { z } from "zod";
import { STATES } from "@/core/customer/types";
import { ApiError, domainApi } from "@/lib/domainApi";
import { activeFieldComplaints } from "@/lib/workspaceData";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return domainApi(["inspector"], async ({ db }) => {
    const params = new URL(request.url).searchParams;
    const state = z.enum(STATES).optional().safeParse(params.get("state") || undefined);
    if (!state.success) throw new ApiError("Select a valid state.");
    const complaints = await activeFieldComplaints(db, state.data);
    return NextResponse.json(params.has("preview") ? complaints.slice(0, 30) : complaints, {
      headers: { "Cache-Control": "private, no-store" },
    });
  });
}
