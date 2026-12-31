import { Suspense } from "react";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";
import RecoveryWorkspace from "@/components/portal/recovery/RecoveryWorkspace";
import RecoveryLoading from "./loading";

export const metadata = { title: "Recovery | Citius Connect" };

export default function RecoveryPage() {
  return (
    <PortalNavigationPalette>
      <Suspense fallback={<RecoveryLoading />}>
        <RecoveryWorkspace />
      </Suspense>
    </PortalNavigationPalette>
  );
}
