import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function TravellersLoading() {
  return <ListLoadingPanel {...LIST_BODIES.travellers} longTitle title="Traveller Master Sheet" />;
}
