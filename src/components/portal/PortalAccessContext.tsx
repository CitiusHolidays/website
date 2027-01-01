"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { BoothAccess } from "@/lib/eventPhotoBooth/contracts";

export interface PortalAccessSnapshot {
  allowed?: boolean;
  email?: string;
  eventPhotoBooth?: BoothAccess;
  externalTourManager?: boolean;
  name?: string;
  /** Payment review is switched on, for somebody who may open invoices. */
  paymentReview?: boolean;
  permissions?: string[];
  roles?: string[];
  staffId?: string;
}

const PortalAccessContext = createContext<PortalAccessSnapshot | undefined>(undefined);

export function PortalAccessProvider({
  access,
  children,
}: {
  access: PortalAccessSnapshot;
  children: ReactNode;
}) {
  return <PortalAccessContext value={access}>{children}</PortalAccessContext>;
}

export function usePortalServerAccess() {
  return useContext(PortalAccessContext);
}
