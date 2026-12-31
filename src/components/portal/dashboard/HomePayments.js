"use client";

import Link from "next/link";
import { formatTotal } from "./homeFormat";

/**
 * One line, while a payment waits to be checked or not every payment has been looked at. No line
 * means that all of them were looked at, and each one matches or was marked (crm/paymentReview).
 */
export function HomePayments({ data }) {
  const { complete, total } = data;
  if (total === 0 && complete) {
    return null;
  }
  return (
    <p className="border-brand-border border-t pt-5 text-sm">
      <Link
        className="font-medium text-citius-blue hover:underline max-lg:inline-flex max-lg:min-h-11 max-lg:items-center"
        href="/portal/payment-review"
        prefetch={false}
      >
        {total === 0
          ? "Payments are still being looked at"
          : `${formatTotal(total, complete)} ${total === 1 ? "payment does" : "payments do"} not match`}
      </Link>
    </p>
  );
}
