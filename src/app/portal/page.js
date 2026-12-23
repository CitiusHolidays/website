import { HomeBodyLoading } from "@/components/portal/PageLoadingPanels";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function PortalPage() {
  return <WorkspacePage body={<HomeBodyLoading />} view="dashboard" />;
}
