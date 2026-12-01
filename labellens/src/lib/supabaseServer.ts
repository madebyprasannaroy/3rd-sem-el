// Server Supabase clients: one acting as the signed-in user (RLS applies) and one with the service role (server-only, after authorization).
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { Role } from "@/core/roles";

const roleUserIdCache = new Map<string, string>();

// Creates a client bound to the request's session cookies, so every query runs as the logged-in user under RLS.
export function supabaseUser() {
  const store = cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "placeholder-anon-key";
  return createServerClient(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      // Cookie writes can fail inside Server Components; middleware refreshes the session, so ignoring is safe.
      setAll: (list: { name: string; value: string; options?: CookieOptions }[]) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {}
      },
    },
  });
}

// Creates a privileged client that bypasses RLS. NEVER import this from client code; use only after checking permissions.
export function supabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "placeholder-service-key";
  return createClient(url, key, {
    auth: { persistSession: false },
  });
}

/**
 * Resolves (or creates via Supabase Admin) a real auth.users UUID for the given demo role
 * (`${role}@labellens.test`) so scans.owner_id is always a valid Postgres UUID.
 */
export async function getOrCreateRoleUserId(role: Role): Promise<string | null> {
  const cached = roleUserIdCache.get(role);
  if (cached) return cached;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || url.includes("placeholder") || url.includes("YOUR-PROJECT")) {
    return null;
  }

  try {
    const admin = supabaseAdmin();
    const targetEmail = `${role}@labellens.test`;

    const { data: listData, error: listErr } = await admin.auth.admin.listUsers({ perPage: 100 });
    if (!listErr && listData?.users) {
      const existing = listData.users.find(
        (u) => u.email?.toLowerCase() === targetEmail
      );
      if (existing?.id) {
        await admin.from("profiles").upsert({
          id: existing.id,
          role,
          display_name: `Demo ${role.charAt(0).toUpperCase() + role.slice(1)}`,
        });
        roleUserIdCache.set(role, existing.id);
        return existing.id;
      }
    }

    const seedPassword =
      role === "inspector"
        ? process.env.SEED_INSPECTOR_PASSWORD
        : role === "manufacturer"
          ? process.env.SEED_MANUFACTURER_PASSWORD
          : process.env.SEED_CUSTOMER_PASSWORD;

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: targetEmail,
      password: seedPassword || `demo-${role}-${crypto.randomUUID()}`,
      email_confirm: true,
    });

    if (!createErr && created?.user?.id) {
      await admin.from("profiles").upsert({
        id: created.user.id,
        role,
        display_name: `Demo ${role.charAt(0).toUpperCase() + role.slice(1)}`,
      });
      roleUserIdCache.set(role, created.user.id);
      return created.user.id;
    }
  } catch (err) {
    console.warn(`Failed to get/create user for role ${role}:`, err);
  }
  return null;
}

// Helper to get or create a valid user UUID in Supabase Auth for scan ownership.
export async function getOrCreateDefaultUserId(): Promise<string | null> {
  return getOrCreateRoleUserId("customer");
}
