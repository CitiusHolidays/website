import { ListBodyLoading } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";
import PortalWorkspace from "@/components/portal/PortalWorkspace";

export default function PortalContractingPage() {
  return (
    <PortalWorkspace
      bodyLoading={<ListBodyLoading {...LIST_BODIES.contracting} />}
      view="contracting"
    />
  );
}
