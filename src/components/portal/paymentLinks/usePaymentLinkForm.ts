"use client";

import { type RefObject, useRef, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { RecordSave } from "@/components/portal/record/recordSave";
import { useRecordEdit } from "@/components/portal/record/useRecordEdit";
import {
  type LeftToAsk,
  newLinkDraft,
  newLinkProblems,
  PAYMENT_LINK_WORDS,
  type PaymentLinkDraft,
  paiseText,
  readAmount,
  TICKED,
} from "@/lib/portal/paymentLinkPresentation";
import { createPaymentLink } from "@/lib/portal/paymentLinkRequests";

/** A link just made. Only the end of the phone number is kept from what was typed. */
export interface MadeLink {
  amount: string;
  customerName: string;
  id: string;
  /** How Cashfree sends it, or "" when staff send it themselves. */
  sent: string;
  url: string;
}

interface Attempt {
  /** The same for every try of one link, so that a repeat never makes a second one. */
  id: string;
  /** An answer never came, so the link may exist and may already hold part of the balance. */
  unsure: boolean;
}

const newAttempt = (): Attempt => ({ id: crypto.randomUUID(), unsure: false });

const NO_ANSWER =
  "No answer came, so the link may or may not have been made. Press the button again: it will not make a second one.";
const ENDS_IN_NEW_FORM = /\s*Open a new form\b.*$/s;
const NOT_DIGITS = /\D/g;

/** The server is done with this form's request. The typed details can still go in a new one. */
function finishedMessage(message: string) {
  return `${message.replace(ENDS_IN_NEW_FORM, "")} Check the list below, then press the button again if you still want a new link.`;
}

function sentText({ customerPhone, sendEmail, sendSms }: PaymentLinkDraft) {
  const ending = customerPhone.replace(NOT_DIGITS, "").slice(-4);
  return [sendSms && `text to the number ending ${ending}`, sendEmail && "email"]
    .filter(Boolean)
    .join(" and by ");
}

/** The form for a new link: its values, its checks and its one request at a time. */
export function usePaymentLinkForm({
  formRef,
  invoice,
  invoiceId,
  left,
  triggerRef,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  invoice: { clientName?: string; invoiceNumber: string };
  invoiceId: string;
  left: LeftToAsk;
  /** Takes the focus when the form closes. */
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const toast = usePortalToast();
  const [attempt, setAttempt] = useState(newAttempt);
  const [made, setMade] = useState<MadeLink | null>(null);
  /** The request on its way. Two presses can come before the first one is drawn: both get this one. */
  const runningRef = useRef<ReturnType<RecordSave> | null>(null);

  const send = async (typed: PaymentLinkDraft) => {
    const minor = readAmount(typed.amount);
    if (minor === null) {
      return { error: "Enter the amount.", ok: false } as const;
    }
    const answer = await createPaymentLink({
      amount: minor / 100,
      clientRequestId: attempt.id,
      customerEmail: typed.customerEmail.trim() || undefined,
      customerName: typed.customerName.trim(),
      customerPhone: typed.customerPhone.trim(),
      expiresInDays: Number(typed.expiresInDays),
      invoiceId,
      purpose: typed.purpose.trim(),
      sendEmail: typed.sendEmail === TICKED,
      sendSms: typed.sendSms === TICKED,
    });
    if (answer.ok) {
      setAttempt(newAttempt());
      if (answer.status === "active" && answer.url) {
        setMade({
          amount: paiseText(minor),
          customerName: typed.customerName.trim(),
          id: answer.id,
          sent: sentText(typed),
          url: answer.url,
        });
        toast.success("Payment link created.");
      } else {
        toast.info(
          `This link was already made. It now says: ${PAYMENT_LINK_WORDS[answer.status]}.`
        );
      }
      return { ok: true } as const;
    }
    const { message, status } = answer;
    if (status === 409 && message && ENDS_IN_NEW_FORM.test(message)) {
      setAttempt(newAttempt());
      return { error: finishedMessage(message), ok: false } as const;
    }
    if (status === null || status >= 500) {
      setAttempt({ ...attempt, unsure: true });
    } else if (status === 400 && !attempt.unsure) {
      // Refused before or by Cashfree: nothing was made, and the corrected details need a new request.
      setAttempt(newAttempt());
    }
    return { error: message ?? NO_ANSWER, ok: false } as const;
  };

  const save: RecordSave = (patch, opened) => {
    const running =
      runningRef.current ?? send({ ...newLinkDraft(invoice, left), ...opened, ...patch });
    runningRef.current = running;
    return running.finally(() => {
      runningRef.current = null;
    });
  };

  const edit = useRecordEdit({
    formRef,
    save,
    saveUnchanged: true,
    triggerRef,
    values: newLinkDraft(invoice, left),
  });
  const draft: PaymentLinkDraft = { ...newLinkDraft(invoice, left), ...edit.draft };
  return {
    ...edit,
    begin: () => {
      setAttempt(newAttempt());
      setMade(null);
      edit.begin();
    },
    draft,
    forgetMade: () => setMade(null),
    made,
    problems: () => newLinkProblems(draft, attempt.unsure ? null : left.leftMinor),
    /** The last try may have made the link, so what is left to ask is not known here. */
    unsure: attempt.unsure,
  };
}

export type PaymentLinkFormState = ReturnType<typeof usePaymentLinkForm>;
