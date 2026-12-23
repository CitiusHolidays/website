import { LeaveBodyLoading, PageLoadingPanel } from "@/components/portal/PageLoadingPanels";

export default function LeaveLoading() {
  return (
    <PageLoadingPanel title="Leave">
      <LeaveBodyLoading />
    </PageLoadingPanel>
  );
}
