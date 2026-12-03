import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { canAccessPortal, getPortalPathForRole } from "@/core/roleView";
import { loadRolePortalScans } from "@/lib/portalData";
import PortalShell from "@/components/layout/PortalShell";
import CustomerDashboard from "@/components/customer/ConsumerPortal";

export const dynamic = "force-dynamic";

export default async function ConsumerPortalPage() {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  if (!canAccessPortal(session.role, "customer")) {
    redirect(getPortalPathForRole(session.role));
  }

  const scans = await loadRolePortalScans(session);

  return (
    <PortalShell userId={session.userId} role="customer" userEmail={session.email} isDemo={session.isDemo}>
      <CustomerDashboard initialScans={scans} userId={session.userId} isDemo={session.isDemo} />
    </PortalShell>
  );
}

