import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import NewScanClient from "@/components/scan/NewScanClient";

export const dynamic = "force-dynamic";

export default async function NewScanPage() {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  return (
    <NewScanClient
      userId={session.userId}
      role={session.role}
      userEmail={session.email}
      isDemo={session.isDemo}
    />
  );
}
