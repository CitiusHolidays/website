import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function SeatAllocationLoading() {
  return <ListLoadingPanel {...LIST_BODIES["seat-allocation"]} title="Seat Allocation" />;
}
