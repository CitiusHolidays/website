"use client";

import type { PaymentLinkStatus } from "@convex/crm/lib/paymentLinkMoney";
import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { PAYMENT_LINK_WORDS, paiseText } from "@/lib/portal/paymentLinkPresentation";
import { cancelPaymentLink, checkPaymentLink } from "@/lib/portal/paymentLinkRequests";

const NO_ANSWER = "No answer came. Check your connection, then try again.";

/** What the last check said. With a status, it holds only while the link has that status. */
interface CheckNote {
  status: PaymentLinkStatus | null;
  text: string;
}

function checkedText(status: PaymentLinkStatus) {
  return status === "active"
    ? "Checked just now. The customer has not paid yet."
    : `Checked just now: ${PAYMENT_LINK_WORDS[status].toLowerCase()}.`;
}

/** Checking and cancelling one link. */
export function usePaymentLinkActions(link: {
  amountMinor: number;
  customerName: string;
  id: string;
  status: PaymentLinkStatus;
}) {
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<CheckNote | null>(null);

  const check = async () => {
    if (checking) {
      return;
    }
    setChecking(true);
    setNote(null);
    const answer = await checkPaymentLink(link.id);
    setChecking(false);
    setNote(
      answer.ok
        ? { status: answer.status, text: answer.message || checkedText(answer.status) }
        : { status: null, text: answer.message ?? NO_ANSWER }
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

  const cancel = () =>
    confirm({
      cancelLabel: "Keep link",
      confirmLabel: "Cancel link",
      losesWork: true,
      message: `${link.customerName} will no longer be able to pay ${paiseText(link.amountMinor)} with it. You can make a new link afterwards.`,
      onConfirm: cancelNow,
      title: "Cancel this payment link?",
    });

  return {
    cancel,
    check,
    checking,
    failed: note?.status === null ? note.text : "",
    note: note?.status === link.status ? note.text : "",
  };
}
