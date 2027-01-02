"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { Textarea } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { SidePanelForm } from "@/components/portal/record/SidePanelForm";
import {
  dayAndTime,
  invoiceHref,
  KIND_NAMES,
  money,
  type PaymentRow,
  paymentWords,
} from "./paymentReviewWords";

const MAX_REASON = 240;

function Part({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section>
      <h3 className="font-semibold text-brand-dark text-sm">{title}</h3>
      <div className="mt-1 text-pretty text-brand-dark text-sm">{children}</div>
    </section>
  );
}

function Facts({ row }: { row: PaymentRow }) {
  const { currency, expectedMinor, orderId, paymentId, refundedMinor, since, subject } = row;
  const facts = [
    ["Invoice or trip", subject ?? (row.kind === "booking_not_saved" ? null : "Unknown")],
    ["Amount", row.amountMinor === null ? "Unknown" : money(row.amountMinor, currency)],
    ["Asked for", expectedMinor === null ? null : money(expectedMinor, currency)],
    ["Refunded so far", refundedMinor > 0 ? money(refundedMinor, currency) : null],
    ["Since", dayAndTime(since)],
    ["Order in Cashfree", orderId ?? null],
    [orderId ? "Payment in Cashfree" : "Id in Cashfree", paymentId],
  ].filter(([, value]) => value !== null);
  return (
    <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-2 border-brand-border border-t pt-4 text-sm">
      {facts.map(([label, value]) => (
        <div className="contents" key={label}>
          <dt className="text-brand-muted">{label}</dt>
          <dd className="break-words text-brand-dark tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One payment: what happened, what to do, and the mark that takes it off the list. */
export function PaymentPanel({
  onClose,
  open,
  row,
}: {
  onClose: () => void;
  open: boolean;
  row: PaymentRow;
}) {
  const markChecked = useMutation(api.crm.paymentReview.markChecked);
  const undoCheck = useMutation(api.crm.paymentReview.undoCheck);
  const toast = usePortalToast();
  const [reason, setReason] = useState("");
  const { canCheck, checked, id } = row;
  const { advice, what } = paymentWords(row);
  const href = invoiceHref(row);
  const save = async () => {
    if (checked) {
      const { undone } = await undoCheck({ checkId: checked.checkId, id });
      if (undone) {
        toast.success("It is on the list again");
      } else {
        toast.info("Somebody else changed this mark. Nothing was changed");
      }
      return;
    }
    const { alreadyBy } = await markChecked({ id, reason });
    if (alreadyBy === null) {
      toast.success("Marked as checked");
    } else {
      toast.info(`${alreadyBy} had already marked it. Your reason was not saved`);
    }
  };
  return (
    <SidePanelForm
      onClose={onClose}
      open={open}
      readFirst
      save={canCheck ? save : undefined}
      saveLabel={checked ? "Put it back on the list" : "Mark as checked"}
      savingLabel="Saving…"
      title={KIND_NAMES[row.kind]}
      unsaved={reason.trim() !== ""}
    >
      <Part title="What happened">{what}</Part>
      <Part title="What to do">{advice}</Part>
      {href ? (
        <Link className="portal-small-btn w-fit" href={href} prefetch={false}>
          Open the invoice
        </Link>
      ) : null}
      <Facts row={row} />
      {checked ? (
        <Part title="Checked">
          <p>{checked.reason}</p>
          <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
            {checked.by}, {dayAndTime(checked.at)}
          </p>
        </Part>
      ) : null}
      {canCheck && !checked ? (
        <Textarea
          fieldKey="reason"
          help="What you found or did. It moves no money and tells nobody."
          label="Reason"
          maxLength={MAX_REASON}
          onChange={setReason}
          required
          value={reason}
        />
      ) : null}
    </SidePanelForm>
  );
}
