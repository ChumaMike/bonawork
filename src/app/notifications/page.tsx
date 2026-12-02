import type { Metadata } from "next";
import { ScreenBoundary } from "@/components/ui/screen-boundary";
import { NotificationsScreen } from "@/features/notifications/screen";

export const metadata: Metadata = {
  title: "Notifications",
  robots: { index: false },
};

export default function Page() {
  return (
    <ScreenBoundary>
      <NotificationsScreen />
    </ScreenBoundary>
  );
}
