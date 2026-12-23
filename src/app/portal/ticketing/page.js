import { TicketDashboardBodyLoading } from "@/components/portal/PageLoadingPanels";
import PortalWorkspace from "@/components/portal/PortalWorkspace";

export default function PortalTicketingPage() {
  return <PortalWorkspace bodyLoading={<TicketDashboardBodyLoading />} view="ticketing" />;
}
