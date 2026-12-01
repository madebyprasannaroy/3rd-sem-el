// Auth helper for server code: returns the current user and their role (or null), so routes can enforce permissions.
import { supabaseUser, getOrCreateRoleUserId } from "./supabaseServer";
import { isRole, type Role } from "@/core/roles";
import { cookies } from "next/headers";

export interface Session {
  userId: string;
  role: Role;
  email?: string;
  isDemo?: boolean;
}

const DEMO_FALLBACK_UUIDS: Record<Role, string> = {
  customer: "00000000-0000-4000-8000-000000000001",
  manufacturer: "00000000-0000-4000-8000-000000000002",
  inspector: "00000000-0000-4000-8000-000000000003",
};

// Reads the verified user from Supabase, then looks up their role in profiles.
// Only falls back to demo persona when an explicit `labellens_demo_role` cookie is set.
// Returns null when unauthenticated.
export async function getSession(): Promise<Session | null> {
  const cookieStore = cookies();
  const demoRoleCookie = cookieStore.get("labellens_demo_role")?.value;

  try {
    const sb = supabaseUser();
    const {
      data: { user },
    } = await sb.auth.getUser();
    if (user) {
      const { data } = await sb.from("profiles").select("role").eq("id", user.id).single();
      if (data && isRole(data.role)) {
        return { userId: user.id, role: data.role, email: user.email, isDemo: false };
      }
      // If profile row missing, default authenticated user safely to customer
      return { userId: user.id, role: "customer", email: user.email, isDemo: false };
    }
  } catch {
    // Supabase unreachable or unconfigured — fall through to explicit demo cookie check
  }

  if (demoRoleCookie && isRole(demoRoleCookie)) {
    const realUuid = await getOrCreateRoleUserId(demoRoleCookie);
    return {
      userId: realUuid || DEMO_FALLBACK_UUIDS[demoRoleCookie],
      role: demoRoleCookie,
      email: `${demoRoleCookie}@labellens.test`,
      isDemo: true,
    };
  }

  return null;
}
