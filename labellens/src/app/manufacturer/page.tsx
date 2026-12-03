import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canAccessPortal, getPortalPathForRole } from "@/core/roleView";
import { loadRolePortalScans } from "@/lib/portalData";
import PortalShell from "@/components/layout/PortalShell";
import ManufacturerDashboard from "@/components/dashboard/ManufacturerDashboard";

export const dynamic = "force-dynamic";

export default async function ManufacturerPortalPage() {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  if (!canAccessPortal(session.role, "manufacturer")) {
    redirect(getPortalPathForRole(session.role));
  }

  const scans = await loadRolePortalScans(session);

  return (
    <PortalShell userId={session.userId} role="manufacturer" userEmail={session.email} isDemo={session.isDemo}>
      <ManufacturerDashboard initialScans={scans} userId={session.userId} isDemo={session.isDemo} />
    </PortalShell>
  );
}

