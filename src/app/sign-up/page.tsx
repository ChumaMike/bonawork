import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { SignUpScreen } from "@/features/accounts/sign-up-screen";

export const metadata: Metadata = { title: "Make an account" };

export default function Page() {
  return (
    <ScreenBoundary>
      <SignUpScreen />
    </ScreenBoundary>
  );
}
