import { PageLoadingPanel, ReportsBodyLoading } from "@/components/portal/PageLoadingPanels";

export default function ReportsLoading() {
  return (
    <PageLoadingPanel search={false} title="Reports">
      <ReportsBodyLoading />
    </PageLoadingPanel>
  );
}
