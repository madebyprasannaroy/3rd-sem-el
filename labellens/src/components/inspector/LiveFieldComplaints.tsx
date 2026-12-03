"use client";

import { useEffect, useState } from "react";
import { jsonRequest } from "@/components/customer/api";
import FieldComplaintFeed, { printComplaints, type FieldComplaint } from "./FieldComplaintFeed";

export default function LiveFieldComplaints({ state = "", version }: { state?: string; version?: number }) {
  const [complaints, setComplaints] = useState<FieldComplaint[]>([]);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const query = new URLSearchParams(state ? { state } : {});
  const reportUrl = `/api/inspector/complaints/report?${query}`;

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading) return;
      loading = true;
      try {
        const items = await jsonRequest<FieldComplaint[]>(`${reportUrl}&preview`, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setComplaints(items);
          setError("");
        }
      } catch (failure) {
        if (!controller.signal.aborted) setError((failure as Error).message);
      } finally {
        loading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [reportUrl, version]);

  async function exportComplaints() {
    const report = window.open("", "_blank");
    if (!report) {
      setError("Allow pop-ups to open the complaints report.");
      return;
    }
    report.opener = null;
    setExporting(true);
    setError("");
    try {
      const items = await jsonRequest<FieldComplaint[]>(reportUrl);
      printComplaints(items, state || "All India", report);
    } catch (failure) {
      report.close();
      setError((failure as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return <FieldComplaintFeed items={complaints} onExport={() => void exportComplaints()} busy={exporting} error={error}/>;
}
