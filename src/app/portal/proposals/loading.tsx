import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function ProposalsLoading() {
  return <ListLoadingPanel {...LIST_BODIES.proposals} title="Proposals" />;
}
