import { ListBodyLoading } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";
import PortalWorkspace from "@/components/portal/PortalWorkspace";

export default function PortalTravellersPage() {
  return (
    <PortalWorkspace
      bodyLoading={<ListBodyLoading {...LIST_BODIES.travellers} />}
      view="travellers"
    />
  );
}
