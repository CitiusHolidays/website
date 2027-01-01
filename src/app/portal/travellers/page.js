import { Suspense } from "react";
import { OldOperationsAddress } from "@/components/portal/operations/OldOperationsAddress";

export default function OldAddressPage() {
  return (
    <Suspense fallback={null}>
      <OldOperationsAddress page="travellers" />
    </Suspense>
  );
}
