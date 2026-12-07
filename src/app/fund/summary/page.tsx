import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { WorkShell } from "@/components/work-shell";
import { FunderSummaryScreen } from "@/features/funder/summary-screen";

export const metadata: Metadata = {
  title: "My funding summary",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <FunderSummaryScreen />
      </WorkShell>
    </ScreenBoundary>
  );
}
