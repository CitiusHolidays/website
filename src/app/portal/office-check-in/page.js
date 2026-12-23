import { PanelBodyLoading } from "@/components/portal/PageLoadingPanels";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function OfficeCheckInPage() {
  return <WorkspacePage body={<PanelBodyLoading />} view="office-check-in" />;
}
