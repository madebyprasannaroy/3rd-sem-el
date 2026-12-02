// Scan page (server part): loads the scan, its fields and signed photo URLs, then renders the enhanced live view.
import AccountScope from "@/components/ui/AccountScope";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getPortalPathForRole, getRoleViewConfig, projectScanFieldsForRole } from "@/core/roleView";
import { supabaseUser, supabaseAdmin } from "@/lib/supabaseServer";
import ScanView, { type Field, type Photo } from "@/components/ScanView";
import DemoRoleSwitcher from "@/components/ui/DemoRoleSwitcher";
import Navbar from "@/components/ui/Navbar";
import { ArrowLeft } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function ScanPage({ params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
  let scan: { id: string; title: string | null; status: string; owner_id: string; scan_type?: string } | null = null;
  let fields: Field[] = [];
  let photos: Photo[] = [];

  try {
    const { data: scanData } = await sb
      .from("scans")
      .select("id,title,status,owner_id,scan_type")
      .eq("id", params.id)
      .single();

    if (scanData) {
      scan = scanData;

      const { data: assets } = await sb
        .from("image_assets")
        .select("id,panel,storage_key")
        .eq("scan_id", params.id);

      const assetPanelById = new Map<string, string>();
      for (const a of assets ?? []) {
        assetPanelById.set(a.id, a.panel);
      }

      const { data: fieldsData } = await sb
        .from("extracted_fields")
        .select("id,key,value,unit,confidence,status,source_asset_id")
        .eq("scan_id", params.id)
        .order("key");

      if (fieldsData) {
        fields = fieldsData.map((f) => ({
          id: f.id,
          key: f.key,
          value: f.value,
          unit: f.unit,
          confidence: f.confidence,
          status: f.status,
          panel_source: f.source_asset_id ? assetPanelById.get(f.source_asset_id) : undefined,
        }));
      }

      photos = await Promise.all(
        (assets ?? []).map(async (a) => {
          const { data } = await sb.storage.from("scan-images").createSignedUrl(a.storage_key, 600);
          return { id: a.id, panel: a.panel, url: data?.signedUrl ?? null };
        })
      );
    }
  } catch {
    // If not found in live DB, scan remains null and will be hydrated from localStorage / IndexedDB on client
  }

  if (!scan) {
    scan = {
      id: params.id,
      title: null,
      status: "needs_review",
      owner_id: session.userId,
    };
    fields = [];
    photos = [];
  }

  const canEdit = scan.owner_id === session.userId || session.role === "inspector" || session.isDemo === true;
  const portalPath = getPortalPathForRole(session.role);
  const viewConfig = getRoleViewConfig(session.role);
  const roleScopedFields = projectScanFieldsForRole(fields, session.role);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <AccountScope userId={session.userId} />
      <DemoRoleSwitcher currentRole={session.role} isDemo={session.isDemo} />
      <Navbar role={session.role} userEmail={session.email} />

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 flex-1 space-y-4">
        <div className="flex items-center justify-between">
          <Link
            href={portalPath}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-700 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to {viewConfig.portalName}</span>
          </Link>
          <div className="text-xs text-slate-500">
            {viewConfig.portalName} • {viewConfig.portalSubtitle}
          </div>
        </div>

        <ScanView
          userId={session.userId}
          scanId={scan.id}
          role={session.role}
          initialTitle={scan.title}
          initialStatus={scan.status}
          initialFields={roleScopedFields}
          photos={photos}
          canEdit={canEdit}
          initialScanType={scan.scan_type}
        />
      </main>
    </div>
  );
}
