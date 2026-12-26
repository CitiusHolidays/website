import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function TicketsLoading() {
  return <ListLoadingPanel {...LIST_BODIES.tickets} title="All Tickets" />;
}
