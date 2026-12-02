import type { Session } from "@/lib/auth";
import { supabaseAdmin, supabaseUser } from "@/lib/supabaseServer";
import type { ScanRow } from "@/components/LiveScanList";
import { filterScansForRole } from "@/core/roleView";

/**
 * Loads role-scoped scan records for the active portal.
 * Customer and manufacturer roles are strictly scoped to `owner_id = session.userId`,
 * even in demo mode. Inspectors have read-all scope.
 */
export async function loadRolePortalScans(session: Session): Promise<ScanRow[]> {
  let scans: ScanRow[] = [];

  try {
    const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
    let query = sb
      .from("scans")
      .select("*")
      .order("created_at", { ascending: false });

    if (session.role !== "inspector") {
      query = query.eq("owner_id", session.userId);
    }

    const { data, error } = await query;
    if (error) {
      throw error;
    }

    if (data && data.length > 0) {
      scans = data.filter(row=>row.deleted_at==null).map(({id,title,status,scan_type,owner_id,created_at})=>({id,title,status,scan_type,owner_id,created_at})) as ScanRow[];
    }
  } catch (err) {
    console.warn("loadRolePortalScans query fallback:", err);
  }

  return filterScansForRole(scans, session.role);
}
