// PATCH /api/scans/:id/fields/:fid: verifies ownership/inspector role, updates extracted_fields, and logs field_edits + audit_events.
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { supabaseUser, supabaseAdmin } from "@/lib/supabaseServer";
import { can } from "@/core/roles";

const Body = z.object({ value: z.string().trim().min(1).max(500) });

export async function PATCH(req: Request, { params }: { params: { id: string; fid: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!can(session.role, "field.correct")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid value" }, { status: 400 });

  const admin = supabaseAdmin();

  try {
    // 1. Verify scan exists and caller owns it (or is an inspector)
    const { data: scan, error: scanErr } = await admin
      .from("scans")
      .select("id, owner_id")
      .eq("id", params.id)
      .single();

    if (scanErr || !scan) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    if (scan.owner_id !== session.userId && session.role !== "inspector") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // 2. Fetch existing field for audit trail & existence check
    const { data: existingField, error: fieldErr } = await admin
      .from("extracted_fields")
      .select("id, key, value")
      .eq("id", params.fid)
      .eq("scan_id", params.id)
      .single();

    if (fieldErr || !existingField) {
      return NextResponse.json({ error: "Field not found" }, { status: 404 });
    }

    // 3. Perform update: authenticated owner uses supabaseUser() so DB trigger captures auth.uid();
    // demo or inspector overrides use supabaseAdmin() + explicit field_edits & audit_events insertion.
    if (!session.isDemo && scan.owner_id === session.userId) {
      const { data, error } = await supabaseUser()
        .from("extracted_fields")
        .update({ value: parsed.data.value })
        .eq("id", params.fid)
        .eq("scan_id", params.id)
        .select("id, value")
        .single();

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Update failed" }, { status: 404 });
      }
      return NextResponse.json(data);
    }

    const atomic=await admin.rpc("ll_correct_field",{p_actor:session.userId,p_scan:params.id,p_field:params.fid,p_value:parsed.data.value});
    if(!atomic.error)return NextResponse.json(atomic.data);
    if(!["PGRST202","42883"].includes(atomic.error.code))return NextResponse.json({error:"Could not save this correction. Refresh and retry."},{status:503});

    const { data, error } = await admin
      .from("extracted_fields")
      .update({ value: parsed.data.value })
      .eq("id", params.fid)
      .eq("scan_id", params.id)
      .select("id, value")
      .single();

    if (error || !data) {
      return NextResponse.json({ error: error?.message || "Update failed" }, { status: 500 });
    }

    if (existingField.value !== parsed.data.value) {
      const { error: editLogErr } = await admin.from("field_edits").insert({
        field_id: params.fid,
        scan_id: params.id,
        old_value: existingField.value,
        new_value: parsed.data.value,
        edited_by: session.userId,
      });
      if (editLogErr) {
        console.warn("field_edits insert warning:", editLogErr.message);
      }

      const { error: auditErr } = await admin.from("audit_events").insert({
        actor_id: session.userId,
        action: "field.corrected",
        target_type: "extracted_field",
        target_id: params.fid,
        detail: {
          key: existingField.key,
          old: existingField.value,
          new: parsed.data.value,
        },
      });
      if (auditErr) {
        console.warn("audit_events insert warning:", auditErr.message);
      }
    }

    return NextResponse.json(data);
  } catch (err: any) {
    console.error("PATCH /api/scans/[id]/fields/[fid] error:", err);
    return NextResponse.json({ error: err?.message || "Failed to update field" }, { status: 500 });
  }
}
