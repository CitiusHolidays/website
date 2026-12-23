import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function TeamLoading() {
  return <ListLoadingPanel {...LIST_BODIES.team} title="Team Directory" />;
}
