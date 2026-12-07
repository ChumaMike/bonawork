import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { OperatorHealthPage } from "@/features/accounts/operator-health";

export const metadata: Metadata = {
  title: "Email and system",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <OperatorHealthPage />
    </ScreenBoundary>
  );
}
