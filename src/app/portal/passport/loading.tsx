import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function PassportLoading() {
  return <ListLoadingPanel {...LIST_BODIES.passport} title="Passport Documents" />;
}
