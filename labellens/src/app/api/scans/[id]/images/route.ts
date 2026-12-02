import { createHash } from "node:crypto";
import { saveImageAsset } from "@/lib/scanPersistence";
// POST /api/scans/:id/images: validates, cleans (strips metadata, resizes) and stores one panel photo, then records it.
import { NextResponse } from "next/server";
import sharp from "sharp";
import { getSession } from "@/lib/auth";
import { supabaseUser, supabaseAdmin } from "@/lib/supabaseServer";
import { can } from "@/core/roles";
import { validateUpload, normalizePanelForDb } from "@/core/uploadValidation";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!can(session.role, "image.upload")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const panel = String(form?.get("panel") ?? "");
  if (!(file instanceof File)) return NextResponse.json({ error: "Missing file" }, { status: 400 });

  const buf = Buffer.from(await file.arrayBuffer());
  const check = validateUpload({ mime: file.type, size: buf.length, panel, head: buf.subarray(0, 12) });
  if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 400 });

  try {
    const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
    const { data: scan, error: scanErr } = await sb
      .from("scans")
      .select("id,owner_id")
      .eq("id", params.id)
      .single();

    if (scanErr || !scan || (scan.owner_id !== session.userId && session.role !== "inspector")) {
      return NextResponse.json({ error: "Scan not found" }, { status: 404 });
    }

    // Re-encode as JPEG: applies EXIF rotation, drops metadata, and limits size to 1600px.
    let out: Buffer;
    let width: number | undefined;
    let height: number | undefined;
    try {
      const img = sharp(buf)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 });
      const res = await img.toBuffer({ resolveWithObject: true });
      out = res.data;
      width = res.info.width;
      height = res.info.height;
    } catch {
      return NextResponse.json({ error: "Could not read image" }, { status: 400 });
    }

    const dbPanel = normalizePanelForDb(panel);
    const key = `${scan.owner_id}/${params.id}/${dbPanel}-${createHash("sha256").update(out).digest("hex")}.jpg`;
    const up = await sb.storage.from("scan-images").upload(key, out, { contentType: "image/jpeg", upsert:true });
    if (up.error) {
      console.error("Image upload error:", up.error);
      return NextResponse.json({ error: `Storage upload failed: ${up.error.message}` }, { status: 500 });
    }

    const {data,error}=await saveImageAsset(supabaseAdmin(),{scan_id:params.id,owner_id:scan.owner_id,panel:dbPanel,storage_key:key,width,height});

    if (error || !data?.id) {
      console.error("Image asset insert error:", error);
      return NextResponse.json(
        { error: error?.message || "Could not save image record" },
        { status: 500 }
      );
    }

    return NextResponse.json({ id: data.id }, { status: 201 });
  } catch (err: any) {
    console.error("POST /api/scans/[id]/images error:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to store image" },
      { status: 500 }
    );
  }
}
