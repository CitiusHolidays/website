import { ListBodyLoading } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function PortalExpensesPage() {
  return (
    <WorkspacePage body={<ListBodyLoading {...LIST_BODIES.expenses} />} head view="expenses" />
  );
}
