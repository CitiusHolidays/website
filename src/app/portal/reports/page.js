import { ReportsBodyLoading } from "@/components/portal/PageLoadingPanels";
import PortalWorkspace from "@/components/portal/PortalWorkspace";

export default function ReportsPage() {
  return <PortalWorkspace bodyLoading={<ReportsBodyLoading />} view="reports" />;
}
