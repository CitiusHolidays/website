import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function AccountsJobCardsLoading() {
  return (
    <ListLoadingPanel {...LIST_BODIES["accounts-job-cards"]} title="Accounts / Job Card Creation" />
  );
}
