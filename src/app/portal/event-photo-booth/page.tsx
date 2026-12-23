import { PanelBodyLoading } from "@/components/portal/PageLoadingPanels";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function EventPhotoBoothPage() {
  return <WorkspacePage body={<PanelBodyLoading />} view="event-photo-booth" />;
}
