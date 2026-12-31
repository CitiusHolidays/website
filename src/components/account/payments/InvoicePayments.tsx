"use client";

import { useState } from "react";
import { ChangedAmount, InvoiceFacts, PayAction, PaymentNotice } from "./PaymentParts";
import { amountText, type InvoiceView, nextPage, refusalNotice } from "./paymentView";
import { usePayInvoice } from "./usePayInvoice";
import { usePaymentStatus } from "./usePaymentStatus";

const CARD = "account-card rounded-2xl p-5 sm:p-8";

/**
 * The invoices of one trip, each a card with its sums, its news and its Pay button. `paymentId` is
 * the payment the customer came back from. Nothing says "paid" but the server's answer about it.
 */
export function InvoicePayments({
  firstId,
  invoices,
  name,
  paymentId,
  returnPath,
}: {
  /** The invoice to show on top. */
  firstId: string | null;
  /** Null while customer payments are switched off: then only the payment itself is shown. */
  invoices: readonly InvoiceView[] | null;
  name: string;
  paymentId: string | null;
  returnPath: string;
}) {
  /** Another payment of theirs that the server named when they pressed Pay. */
  const [namedId, setNamedId] = useState<string | null>(null);
  const { checkAgain, notice, status } = usePaymentStatus(
    namedId ?? paymentId,
    invoices?.map(({ id, receivedMinor }) => `${id} ${receivedMinor}`).join() ?? ""
  );
  const { busyId, mayRetry, outcomeOf, pay, sumChanged } = usePayInvoice({
    invoices,
    onKnownPayment: (id) => {
      setNamedId(id);
      checkAgain();
    },
  });
  const handlers = { checkAgain, name, returnPath };
  const isFirst = ({ id }: InvoiceView) => Number(id === firstId);
  const ordered = invoices && [...invoices].sort((left, right) => isFirst(right) - isFirst(left));
  const invoiceOfPayment = invoices?.find(({ id }) => id === status?.invoiceId);

  return (
    <>
      {notice && !invoiceOfPayment ? (
        <div className={`${CARD} mb-5`}>
          <h2 className="account-display text-2xl text-[var(--account-ink)]">Your payment</h2>
          <PaymentNotice {...handlers} notice={notice} />
        </div>
      ) : null}
      {invoices?.length === 0 ? (
        <p className={`${CARD} text-[var(--account-muted)] text-sm leading-6`}>
          There is no invoice for this trip yet. It will appear here once Citius has made it.
        </p>
      ) : null}
      <ul className="grid gap-5">
        {ordered?.map((invoice) => {
          const mine = outcomeOf(invoice);
          const news = invoice.id === invoiceOfPayment?.id ? notice : null;
          // A press is newer than what became of the payment before it, unless it points to that one.
          const shown =
            mine?.refusal && !mine.refusal.paymentId ? refusalNotice(mine.refusal) : news;
          const { changedMinor } = mine ?? {};
          const offered = invoice.dueMinor > 0 ? changedMinor : undefined;
          return (
            <li className={CARD} key={invoice.id}>
              <h2 className="font-medium text-[var(--account-muted)] text-sm">
                Invoice {invoice.invoiceNumber}
              </h2>
              <p className="account-display mt-1 break-words text-3xl text-[var(--account-ink)] tabular-nums sm:text-4xl">
                {invoice.dueMinor > 0 ? `${amountText(invoice.dueMinor)} due` : "Nothing due"}
              </p>
              <div className="mt-6 border-[var(--account-border)] border-t pt-5">
                <InvoiceFacts invoice={invoice} />
              </div>
              <PaymentNotice
                {...handlers}
                mayRetry={mayRetry}
                notice={shown}
                payAgain={() => pay(invoice, nextPage(invoice).amountMinor)}
                pressed={mine !== null}
              />
              <p className="mt-6 text-[var(--account-ink)] text-sm empty:hidden" role="status">
                {sumChanged(invoice) && invoice.dueMinor > 0
                  ? "The amount changed. Please press again to pay the new amount."
                  : ""}
              </p>
              {offered === undefined ? null : (
                <ChangedAmount
                  amountMinor={offered}
                  disabled={busyId !== null}
                  onContinue={() => pay(invoice, offered)}
                />
              )}
              {invoice.dueMinor > 0 && offered === undefined && (shown?.payable ?? true) ? (
                <PayAction
                  busy={busyId === invoice.id}
                  disabled={busyId !== null && busyId !== invoice.id}
                  invoice={invoice}
                  onPay={(amountMinor) => pay(invoice, amountMinor)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
