import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function VisaLoading() {
  return <ListLoadingPanel {...LIST_BODIES.visa} longTitle title="Visa Tracking" />;
}
