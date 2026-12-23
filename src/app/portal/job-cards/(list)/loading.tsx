import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function JobCardsLoading() {
  return <ListLoadingPanel {...LIST_BODIES["job-cards"]} title="Job Cards" />;
}
