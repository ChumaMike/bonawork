import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { OperatorRepairsPage } from "@/features/accounts/operator-pages";

export const metadata: Metadata = {
  title: "Repairs",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <OperatorRepairsPage />
    </ScreenBoundary>
  );
}
