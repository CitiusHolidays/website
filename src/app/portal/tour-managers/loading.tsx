import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function TourManagersLoading() {
  return <ListLoadingPanel {...LIST_BODIES["tour-managers"]} title="Tour Managers" />;
}
