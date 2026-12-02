import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { AccountScreen } from "@/features/accounts/account-screen";

export const metadata: Metadata = {
  title: "Your account",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <AccountScreen />
    </ScreenBoundary>
  );
}
