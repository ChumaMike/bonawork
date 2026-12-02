import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { OperatorPlacesPage } from "@/features/accounts/operator-pages";

export const metadata: Metadata = {
  title: "Schools and organisations",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <OperatorPlacesPage />
    </ScreenBoundary>
  );
}
