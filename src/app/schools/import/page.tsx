import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { ImportSchoolsPage } from "@/features/schools/import-screen";

export const metadata: Metadata = { title: "Import schools", robots: { index: false } };

export default function Page() {
  return (
    <ScreenBoundary>
      <ImportSchoolsPage />
    </ScreenBoundary>
  );
}
