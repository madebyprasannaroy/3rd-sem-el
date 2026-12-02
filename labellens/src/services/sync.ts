import type { SupabaseClient } from "@supabase/supabase-js";

export function subscribeUserChanges(client: SupabaseClient, userId: string, refresh: () => void, failed: () => void) {
  const channel = client.channel(`workspace-${userId}-${Math.random().toString(36).slice(2)}`);
  for (const table of ["scans", "image_assets", "customer_complaints"]) {
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `owner_id=eq.${userId}` }, refresh);
  }
  channel.subscribe(status => {
    if (status === "SUBSCRIBED") refresh();
    else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) failed();
  });
  return () => { void client.removeChannel(channel).catch(() => {}); };
}
