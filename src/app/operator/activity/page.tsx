import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { OperatorActivityPage } from "@/features/accounts/operator-pages";

export const metadata: Metadata = {
  title: "Activity",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <OperatorActivityPage />
    </ScreenBoundary>
  );
}
