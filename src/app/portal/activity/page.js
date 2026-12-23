import { NotificationsLoading } from "@/components/portal/NotificationsLoading";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function PortalActivityPage() {
  return <WorkspacePage body={<NotificationsLoading />} view="activity" />;
}
