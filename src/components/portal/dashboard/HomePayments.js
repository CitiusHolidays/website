"use client";

import Link from "next/link";
import { formatTotal } from "./homeFormat";

/** One line, only while a payment waits to be checked (crm/paymentReview). */
export function HomePayments({ data }) {
  const { complete, total } = data;
  if (!total) {
    return null;
  }
  return (
    <p className="border-brand-border border-t pt-5 text-sm">
      <Link
        className="font-medium text-citius-blue hover:underline max-lg:inline-flex max-lg:min-h-11 max-lg:items-center"
        href="/portal/payment-review"
        prefetch={false}
      >
        {`${formatTotal(total, complete)} ${total === 1 ? "payment does" : "payments do"} not match`}
      </Link>
    </p>
  );
}
