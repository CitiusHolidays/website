import { PageLoadingPanel, ScheduleBodyLoading } from "@/components/portal/PageLoadingPanels";

export default function FlightsLoading() {
  return (
    <PageLoadingPanel title="Flights & PNR">
      <ScheduleBodyLoading />
    </PageLoadingPanel>
  );
}
