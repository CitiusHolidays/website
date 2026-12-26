import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function InboundLeadsLoading() {
  return <ListLoadingPanel {...LIST_BODIES["inbound-leads"]} title="Inbound Leads" />;
}
