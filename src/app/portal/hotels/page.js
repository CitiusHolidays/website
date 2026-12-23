import { Suspense } from "react";
import { TableLoading } from "@/components/portal/ListDetailLoadingPanel";
import { RoomCountBodyLoading, TabsLoading } from "@/components/portal/PageLoadingPanels";
import PortalWorkspace from "@/components/portal/PortalWorkspace";
import { TabLoading } from "@/components/portal/TabLoading";

const LIST = (
  <div>
    <TabsLoading width="w-68" />
    <TableLoading columnCount={8} />
  </div>
);
const BODY_LOADING = (
  <Suspense fallback={<RoomCountBodyLoading />}>
    <TabLoading first={<RoomCountBodyLoading />} tabs={{ hotels: LIST, rooming: LIST }} />
  </Suspense>
);

export default function PortalHotelsPage() {
  return <PortalWorkspace bodyLoading={BODY_LOADING} view="hotels" />;
}
