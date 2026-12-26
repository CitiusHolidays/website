import { FinanceBodyLoading } from "@/components/portal/PageLoadingPanels";
import WorkspacePage from "@/components/portal/WorkspacePage";

export default function PortalFinancePage() {
  return <WorkspacePage body={<FinanceBodyLoading />} head view="finance" />;
}
