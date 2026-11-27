import type { ReactNode } from "react";
import type { Role } from "@/core/roles";
import { ConstellationScene } from "@/components/shaders/ConstellationScene";
import DemoRoleSwitcher from "@/components/ui/DemoRoleSwitcher";
import Navbar from "@/components/ui/Navbar";

interface PortalShellProps {
  role: Role;
  userEmail?: string;
  isDemo?: boolean;
  children: ReactNode;
}

/**
 * Shared dark ConstellationField + Tenor Sans shell wrapping each isolated portal.
 */
export default function PortalShell({
  role,
  userEmail,
  isDemo = false,
  children,
}: PortalShellProps) {
  return (
    <div className="relative min-h-screen bg-slate-950/40 text-slate-100 flex flex-col overflow-hidden font-tenor">
      <ConstellationScene />
      <DemoRoleSwitcher currentRole={role} isDemo={isDemo} />
      <Navbar role={role} userEmail={userEmail} />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 relative z-10">
        {children}
      </main>
    </div>
  );
}

