import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { SchoolSummaryScreen } from "@/features/school/workspace-screen";

export const metadata: Metadata = { title: "Repair summary", robots: { index: false } };

export default function Page() {
  return (
    <ScreenBoundary>
      <SchoolSummaryScreen />
    </ScreenBoundary>
  );
}
