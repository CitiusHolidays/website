import { SettingsBodyLoading } from "@/components/portal/PageLoadingPanels";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function PortalSettingsPage() {
  return <WorkspacePage body={<SettingsBodyLoading />} head view="settings" />;
}
