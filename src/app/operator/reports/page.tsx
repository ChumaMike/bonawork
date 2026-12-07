import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { OperatorReportsPage } from "@/features/moderation/reports-screen";

export const metadata: Metadata = { title: "Reports to check", robots: { index: false } };

export default function Page() {
  return (
    <ScreenBoundary>
      <OperatorReportsPage />
    </ScreenBoundary>
  );
}
