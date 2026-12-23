import {
  PageLoadingPanel,
  TicketDashboardBodyLoading,
} from "@/components/portal/PageLoadingPanels";

export default function TicketDashboardLoading() {
  return (
    <PageLoadingPanel longTitle search={false} title="Ticket Dashboard">
      <TicketDashboardBodyLoading />
    </PageLoadingPanel>
  );
}
