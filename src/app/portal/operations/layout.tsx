import "./operations.css";
import { type ReactNode, Suspense } from "react";
import { OperationsGate } from "@/components/portal/operations/OperationsGate";
import { OperationsLoading } from "@/components/portal/operations/OperationsLoading";
import { OperationsProvider } from "@/components/portal/operations/OperationsProvider";

export const metadata = { title: "Operations | Citius Connect" };

/** Holds the trips over every page of the area, so changing the page or the view loads nothing again. */
export default function OperationsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<OperationsLoading />}>
      <OperationsGate>
        <OperationsProvider>{children}</OperationsProvider>
      </OperationsGate>
    </Suspense>
  );
}
