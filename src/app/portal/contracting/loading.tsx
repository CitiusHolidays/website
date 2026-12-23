import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function ContractingLoading() {
  return <ListLoadingPanel {...LIST_BODIES.contracting} longTitle title="Contracting Dashboard" />;
}
