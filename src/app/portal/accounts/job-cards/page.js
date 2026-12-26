import { ListBodyLoading } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";
import PortalWorkspace from "@/components/portal/PortalWorkspace";

export default function PortalAccountsJobCardsPage() {
  return (
    <PortalWorkspace
      bodyLoading={<ListBodyLoading {...LIST_BODIES["accounts-job-cards"]} />}
      view="accounts-job-cards"
    />
  );
}
