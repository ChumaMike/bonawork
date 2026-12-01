import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { OperatorScreen } from "@/features/accounts/operator-screen";

export const metadata: Metadata = {
  title: "People and accounts",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <OperatorScreen />
    </ScreenBoundary>
  );
}
