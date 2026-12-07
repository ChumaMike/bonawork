import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { WorkShell } from "@/components/work-shell";
import { RequestsScreen } from "./screen";

export const metadata: Metadata = {
  title: "Requests about personal information",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <RequestsScreen />
      </WorkShell>
    </ScreenBoundary>
  );
}
