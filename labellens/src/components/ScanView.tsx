"use client";

import type { Role } from "@/core/roles";
import EnhancedScanView, { type Field, type Photo } from "./scan/EnhancedScanView";

export type { Field, Photo };

export default function ScanView(props: {
  userId?: string;
  scanId: string;
  role?: Role;
  initialTitle?: string | null;
  initialStatus: string;
  initialFields: Field[];
  photos: Photo[];
  canEdit: boolean;
  initialScanType?: string | null;
}) {
  return <EnhancedScanView {...props} />;
}
