// GET /api/scans/:id/fields: returns extracted fields for a scan after checking ownership or inspector role.
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { supabaseAdmin, supabaseUser } from "@/lib/supabaseServer";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
    const { data: scan, error: scanErr } = await sb
      .from("scans")
      .select("id, owner_id, title, status, scan_type")
      .eq("id", params.id)
      .maybeSingle();

    if (scanErr || !scan) {
      return NextResponse.json({ error: "Scan not found", fields: [] }, { status: 404 });
    }

    if (scan.owner_id !== session.userId && session.role !== "inspector") {
      return NextResponse.json({ error: "Forbidden", fields: [] }, { status: 403 });
    }

    const { data: fields, error: fieldsErr } = await sb
      .from("extracted_fields")
      .select("id, key, value, unit, confidence, status, source_asset_id")
      .eq("scan_id", params.id)
      .order("key");

    if (fieldsErr) {
      return NextResponse.json({ error: fieldsErr.message, fields: [] }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      scan,
      fields: fields || [],
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to load scan fields", fields: [] },
      { status: 500 }
    );
  }
}
