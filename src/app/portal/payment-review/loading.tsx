import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { LIST_BODIES } from "@/components/portal/listBodies";

export default function PaymentReviewLoading() {
  return <ListLoadingPanel {...LIST_BODIES["payment-review"]} note title="Payment review" />;
}
