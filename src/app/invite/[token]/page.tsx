import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { InviteScreen } from "@/features/accounts/invite-screen";

export const metadata: Metadata = {
  title: "Make your account",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <InviteScreen />
    </ScreenBoundary>
  );
}
