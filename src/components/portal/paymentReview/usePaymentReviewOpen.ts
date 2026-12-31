"use client";

import { api } from "@convex/_generated/api";
import { useConvex } from "convex/react";
import { useEffect, useState } from "react";

/**
 * Whether Payment review belongs in the menu. Asked once when the workspace opens: a switch that an
 * Admin sets once is not worth a live read on every page (docs/STAFF_WORKSPACE_PERFORMANCE.md).
 */
export function usePaymentReviewOpen(mayRead: boolean) {
  const convex = useConvex();
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (!mayRead) {
      return;
    }
    let left = false;
    convex.query(api.crm.paymentReview.isOpen, {}).then(
      (answer) => {
        if (!left) {
          setIsOpen(answer);
        }
      },
      // Without an answer the menu stays as it was before this page.
      () => undefined
    );
    return () => {
      left = true;
    };
  }, [convex, mayRead]);
  return mayRead && isOpen;
}
