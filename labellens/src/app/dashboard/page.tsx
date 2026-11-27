// Dashboard router: redirects each authenticated/demo role to its strictly isolated portal route.
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getPortalPathForRole } from "@/core/roleView";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  redirect(getPortalPathForRole(session.role));
}
