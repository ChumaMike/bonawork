import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { OperatorPeoplePage } from "@/features/accounts/operator-pages";

export const metadata: Metadata = {
  title: "People",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <OperatorPeoplePage />
    </ScreenBoundary>
  );
}
