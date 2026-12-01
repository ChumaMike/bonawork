import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { ResetScreen } from "@/features/accounts/reset-screen";

export const metadata: Metadata = {
  title: "Choose a new password",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <ResetScreen />
    </ScreenBoundary>
  );
}
