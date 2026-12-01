import type { ReactNode } from "react";
import type { Role } from "@/core/roles";
import DemoRoleSwitcher from "@/components/ui/DemoRoleSwitcher";
import Navbar from "@/components/ui/Navbar";

interface PortalShellProps {
  role: Role;
  userEmail?: string;
  isDemo?: boolean;
  children: ReactNode;
}

/**
 * Clean, lightweight Light Mode shell wrapping each isolated portal.
 */
export default function PortalShell({
  role,
  userEmail,
  isDemo = false,
  children,
}: PortalShellProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <DemoRoleSwitcher currentRole={role} isDemo={isDemo} />
      <Navbar role={role} userEmail={userEmail} />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {children}
      </main>
    </div>
  );
}
