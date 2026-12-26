"use client";

import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { PaymentLinkFinding } from "@/lib/paymentLinks/contracts";
import { indiaTime, PAYMENT_LINK_WORDS, paiseText } from "@/lib/portal/paymentLinkPresentation";
import { cancelPaymentLink, checkPaymentLink } from "@/lib/portal/paymentLinkRequests";

const NO_ANSWER = "No answer came. Check your connection, then try again.";

/** What the last check said. It holds only while the link is as it was then. */
interface CheckNote {
  at: number;
  failed: boolean;
  finding: PaymentLinkFinding | null;
  status: PaymentLinkStatus;
  text: string;
}

function checkedText(status: PaymentLinkStatus, at: number) {
  return status === "active"
    ? `Checked at ${indiaTime(at)}. The customer has not paid yet.`
    : `Checked at ${indiaTime(at)}: ${PAYMENT_LINK_WORDS[status].toLowerCase()}.`;
}

/** An answer from before a link's end says nothing about what happened at its end. */
function stillHolds(
  note: CheckNote,
  link: { expiresAt: string; status: PaymentLinkStatus },
  now: number
) {
  const end = Date.parse(link.expiresAt);
  return note.status === link.status && (note.at >= end || now < end);
}

/** Checking and cancelling one link. */
export function usePaymentLinkActions(
  link: {
    amountMinor: number;
    customerName: string;
    expiresAt: string;
    id: string;
    status: PaymentLinkStatus;
  },
  now: number,
  onFinding: (finding: PaymentLinkFinding | null) => void
) {
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const [checking, setChecking] = useState(false);
  const [saved, setNote] = useState<CheckNote | null>(null);
  const note = saved && stillHolds(saved, link, now) ? saved : null;

  const check = async () => {
    if (checking) {
      return;
    }
    setChecking(true);
    setNote(null);
    const answer = await checkPaymentLink(link.id);
    const at = Date.now();
    onFinding(answer.ok ? answer.finding : null);
    setChecking(false);
    setNote(
      answer.ok
        ? {
            at,
            failed: false,
            finding: answer.finding,
            status: answer.status,
            text: answer.message || checkedText(answer.status, at),
          }
        : {
            at,
            failed: true,
            finding: null,
            status: link.status,
            text: answer.message ?? NO_ANSWER,
          }
    );
  };

  const cancelNow = async () => {
    const answer = await cancelPaymentLink(link.id);
    if (!answer.ok) {
      throw new Error(answer.message ?? NO_ANSWER);
    }
    setNote(null);
    if (answer.status === "cancelled") {
      toast.success("Payment link cancelled.");
    } else {
      toast.info(
        `The link was not cancelled. It is ${PAYMENT_LINK_WORDS[answer.status].toLowerCase()}.`
      );
    }
  };

  /** `row` takes the focus afterwards when the button that asked has gone with the old status. */
  const cancel = (row: () => HTMLElement | null) =>
    confirm({
      cancelLabel: "Keep link",
      confirmLabel: "Cancel link",
      focusWithoutOrigin: row,
      losesWork: true,
      message: `${link.customerName} will no longer be able to pay ${paiseText(link.amountMinor)} with it. You can make a new link afterwards.`,
      onConfirm: cancelNow,
      title: "Cancel this payment link?",
    });

  return {
    /** When Cashfree last answered, or 0. */
    answeredAt: note && !note.failed ? note.at : 0,
    cancel,
    check,
    checking,
    failed: note?.failed ? note.text : "",
    finding: note?.finding ?? null,
    note: note && !note.failed ? note.text : "",
  };
}
