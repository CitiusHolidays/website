import { Suspense } from "react";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";
import PaymentReviewWorkspace from "@/components/portal/paymentReview/PaymentReviewWorkspace";
import PaymentReviewLoading from "./loading";

export const metadata = { title: "Payment review | Citius Connect" };

export default function PaymentReviewPage() {
  return (
    <PortalNavigationPalette>
      <Suspense fallback={<PaymentReviewLoading />}>
        <PaymentReviewWorkspace />
      </Suspense>
    </PortalNavigationPalette>
  );
}
