import { ListBodyLoading } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function ApprovalsPage() {
  return (
    <WorkspacePage body={<ListBodyLoading {...LIST_BODIES.approvals} />} head view="approvals" />
  );
}
