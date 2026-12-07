import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { WorkShell } from "@/components/work-shell";
import { SchoolReportPage } from "@/features/school/report-page";

export const metadata: Metadata = { title: "Report", robots: { index: false } };

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <SchoolReportPage />
      </WorkShell>
    </ScreenBoundary>
  );
}
