import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { WorkShell } from "@/components/work-shell";
import { RepairReportScreen } from "@/features/repairs/report-screen";

export const metadata: Metadata = { title: "Repair report", robots: { index: false } };

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <RepairReportScreen />
      </WorkShell>
    </ScreenBoundary>
  );
}
