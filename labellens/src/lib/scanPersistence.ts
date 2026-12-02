import type { SupabaseClient } from "@supabase/supabase-js";

export const missingUpgrade = (error: { code?: string } | null) => Boolean(error && ["PGRST202", "PGRST204", "42703", "42883"].includes(error.code ?? ""));
export async function saveImageAsset(db: SupabaseClient, row: Record<string, unknown>) {
  const result=await db.from("image_assets").upsert({...row,upload_key:row.storage_key},{onConflict:"scan_id,upload_key"}).select("id").single();
  if(!result.error||!missingUpgrade(result.error))return result;
  const existing=await db.from("image_assets").select("id").eq("scan_id",row.scan_id).eq("storage_key",row.storage_key).maybeSingle();
  return existing.data?{data:existing.data,error:null}:db.from("image_assets").insert(row).select("id").single();
}
export async function createPersistedScan(db: SupabaseClient, input: { ownerId: string; title?: string; scanType?: string; requestId?: string; offlineId?: string; state?: string; city?: string }) {
  const rpc = await db.rpc("ll_create_scan", { p_actor: input.ownerId, p_title: input.title ?? "", p_type: input.scanType === "draft_label" ? "draft_label" : "product", p_request: input.requestId ?? null, p_offline: input.offlineId ?? null, p_state: input.state ?? null, p_city: input.city ?? null });
  if (!rpc.error && rpc.data) return { data: { id: String(rpc.data) }, error: null };
  // The established scanner still works before the optional upgrade is applied.
  if (rpc.error && !missingUpgrade(rpc.error)) return { data: null, error: rpc.error };
  return db.from("scans").insert({ owner_id: input.ownerId, title: input.title || null, scan_type: input.scanType === "draft_label" ? "draft_label" : "product", status: "needs_review" }).select("id").single();
}

export async function persistExtractedFields(db: SupabaseClient, ownerId: string, scanId: string, fields: Record<string, unknown>[], metadata: Record<string, unknown> = {}) {
  const result = await db.rpc("ll_commit_extraction", { p_actor: ownerId, p_scan: scanId, p_fields: fields, p_metadata: metadata });
  if (!result.error || !missingUpgrade(result.error)) return result;
  // Compatibility with schemas 0001–0003. Preserve any field with edit history.
  const existing = await db.from("extracted_fields").select("id,key").eq("scan_id", scanId);
  if (existing.error) return { data: null, error: existing.error };
  const edits = await db.from("field_edits").select("field_id").eq("scan_id", scanId);
  if (edits.error) return { data: null, error: edits.error };
  const protectedIds = new Set((edits.data ?? []).map(e => e.field_id));
  for (const f of fields) {
    const { bounding_box: _box, reviewed_value: _review, ...legacy } = f;
    const previous = existing.data?.find(e => e.key === f.key);
    if (previous && protectedIds.has(previous.id)) continue;
    const write = previous ? await db.from("extracted_fields").update(legacy).eq("id", previous.id) : await db.from("extracted_fields").insert({ ...legacy, scan_id: scanId });
    if (write.error) return { data: null, error: write.error };
  }
  return { data: true, error: null };
}
