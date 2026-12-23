import PortalWorkspace from "@/components/portal/PortalWorkspace";
import { QueriesBodyLoading } from "@/components/portal/workspace/QueriesLoadingPanel";

export default function PortalQueriesPage() {
  return <PortalWorkspace bodyLoading={<QueriesBodyLoading />} view="queries" />;
}
