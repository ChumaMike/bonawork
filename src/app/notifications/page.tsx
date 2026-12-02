import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { NotificationsScreen } from "@/features/notifications/screen";
import { WorkShell } from "@/components/work-shell";

export const metadata: Metadata = {
  title: "Notifications",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <WorkShell>
        <NotificationsScreen />
      </WorkShell>
    </ScreenBoundary>
  );
}
