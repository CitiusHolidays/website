"use client";

import { api } from "@convex/_generated/api";
import { usePaymentPages } from "./usePaymentPages";

/**
 * For the Finance home: how many payments wait to be checked. It answers with the first page, so the
 * home does not wait for the rest, and `complete` says whether everything was looked at.
 */
export function usePaymentsWaiting(asked: boolean, signedIn: boolean) {
  const { pages, retry, state } = usePaymentPages(api.crm.paymentReview.waiting, asked, signedIn);
  if (state === "failed") {
    return { data: undefined, retry };
  }
  if (pages.length === 0) {
    return { data: undefined };
  }
  const total = new Set(pages.flatMap(({ ids }) => ids)).size;
  return { data: { complete: state === "done", total } };
}
