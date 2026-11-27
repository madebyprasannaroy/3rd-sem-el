import type { Session } from "@/lib/auth";
import { supabaseAdmin, supabaseUser } from "@/lib/supabaseServer";
import type { ScanRow } from "@/components/LiveScanList";
import { filterScansForRole } from "@/core/roleView";

/**
 * Loads role-scoped scan records for the active portal.
 * Returns only records authorized and relevant for `session.role`.
 */
export async function loadRolePortalScans(session: Session): Promise<ScanRow[]> {
  let scans: ScanRow[] = [];

  try {
    const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
    const { data } = await sb
      .from("scans")
      .select("id,title,status,scan_type,owner_id,created_at")
      .order("created_at", { ascending: false });

    if (data && data.length > 0) {
      scans = data as ScanRow[];
    }
  } catch {
    // Fallback to demo seed records when Supabase is unconfigured or unreachable
  }

  if (scans.length === 0) {
    scans = [
      {
        id: "sample-scan-1",
        title: "NutriChoice Digestive Cookies 100g",
        status: "needs_review",
        scan_type: "product",
        owner_id: session.userId,
        created_at: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
      },
      {
        id: "sample-scan-2",
        title: "Mango Nectar Real Fruit 200ml",
        status: "completed",
        scan_type: "product",
        owner_id: session.userId,
        created_at: new Date(Date.now() - 1000 * 60 * 180).toISOString(),
      },
      {
        id: "sample-draft-1",
        title: "Choco Crunch Bar 50g Pre-Print Proof",
        status: "needs_review",
        scan_type: "draft_label",
        owner_id: session.userId,
        created_at: new Date(Date.now() - 1000 * 60 * 360).toISOString(),
      },
    ];
  }

  return filterScansForRole(scans, session.role);
}

