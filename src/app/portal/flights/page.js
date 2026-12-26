import { Suspense } from "react";
import { TableLoading } from "@/components/portal/ListDetailLoadingPanel";
import { ScheduleBodyLoading, TabsLoading } from "@/components/portal/PageLoadingPanels";
import PortalWorkspace from "@/components/portal/PortalWorkspace";
import { TabLoading } from "@/components/portal/TabLoading";

const LIST = (
  <div>
    <TabsLoading width="w-40" />
    <TableLoading columnCount={8} />
  </div>
);
const BODY_LOADING = (
  <Suspense fallback={<ScheduleBodyLoading />}>
    <TabLoading first={<ScheduleBodyLoading />} tabs={{ pnrs: LIST }} />
  </Suspense>
);

export default function PortalFlightsPage() {
  return <PortalWorkspace bodyLoading={BODY_LOADING} view="flights" />;
}
