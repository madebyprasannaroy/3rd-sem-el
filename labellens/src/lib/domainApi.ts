import { NextResponse } from "next/server";
import { getSession, type Session } from "./auth";
import { supabaseAdmin } from "./supabaseServer";
import type { Role } from "@/core/roles";

export class ApiError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export type DomainContext = { session: Session; db: ReturnType<typeof supabaseAdmin> };

/** Existing cookie/demo authentication remains authoritative. Privileged data
 * access below is always scoped explicitly to the verified actor. */
export async function domainApi(roles: Role[], action: (context: DomainContext) => Promise<Response>) {
  try {
    const session = await getSession();
    if (!session) throw new ApiError("Sign in to continue.", 401);
    if (!roles.includes(session.role)) throw new ApiError("This action requires the appropriate workspace role.", 403);
    return await action({ session, db: supabaseAdmin() });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    const e = error as { code?: string; message?: string };
    if (e.code === "40001") return NextResponse.json({ error: "This record changed on another device. Refresh and review the latest version before saving." }, { status: 409 });
    if (e.code === "23505") return NextResponse.json({ error: "This identifier is already registered. Refresh the record before retrying." }, { status: 409 });
    if (e.code === "P0001" || e.code === "22023") return NextResponse.json({ error: e.message || "Check the supplied evidence and record ownership." }, { status: 400 });
    console.error("Workspace operation failed", e.code, e.message);
    return NextResponse.json({ error: "Workspace data is unavailable. Check connectivity and apply the additive migrations 0004–0008 in order. Your existing scanner remains available." }, { status: 503 });
  }
}

export function requireData<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data;
}
