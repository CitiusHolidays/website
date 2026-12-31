import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { accountPaymentsHref } from "@/lib/account/accountAddress";
import { askForPage } from "./paymentRequests";
import { type InvoiceView, nextPage, type OpenedPage, type Refusal } from "./paymentView";

/** How long an earlier page that nobody could confirm is left alone, as the server asks. */
const UNCONFIRMED_WAIT_MS = 2 * 60_000;

/** What the invoice asked for on the screen when Pay was pressed. */
const askedOn = (invoice: InvoiceView) => `${invoice.dueMinor} ${nextPage(invoice).amountMinor}`;

/** The customer's own payment came in: a page that stood open is gone, and just its sum was added. */
function isOwnPayment(before: InvoiceView, now: InvoiceView) {
  const paidMinor = now.receivedMinor - before.receivedMinor;
  const pagesOver = ({ openPayments }: InvoiceView) =>
    openPayments.filter(({ amountMinor }) => amountMinor === paidMinor).length;
  return (
    paidMinor > 0 && now.totalMinor === before.totalMinor && pagesOver(now) < pagesOver(before)
  );
}

interface Outcome {
  /** The invoice at the press. */
  before: InvoiceView;
  /** The payment page asks for another sum than the button said. Its address is not kept. */
  changedMinor?: number;
  invoiceId: string;
  /** `askedOn` at the press: the outcome of a sum that is gone says nothing any more. */
  on: string;
  refusal?: Refusal;
}

/**
 * Pay, for one invoice at a time. Every press asks the server for the page, with the sum the person
 * sees, and leaves for it only when both agree with what the invoice asks for on the screen by then. No page is held for later: by then it may be paid,
 * closed or for an old sum. The id of a press is kept until the server names a page, so a lost
 * answer or a second press gets the same one.
 */
export function usePayInvoice({
  invoices,
  onKnownPayment,
}: {
  /** The invoices on the screen now. */
  invoices: readonly InvoiceView[] | null;
  /** A payment of ours to ask about: the server named it, or the browser came back from it. */
  onKnownPayment: (paymentId: string) => void;
}) {
  const requestIds = useRef(new Map<string, string>());
  const busyRef = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [waited, setWaited] = useState<Outcome | null>(null);

  const leftForRef = useRef<string | null>(null);
  const shownRef = useRef(invoices);
  useLayoutEffect(() => {
    shownRef.current = invoices;
  }, [invoices]);

  // Back from Cashfree, a browser can show this page as it was left: its button busy, its news old.
  const comeBack = useEffectEvent((event: PageTransitionEvent) => {
    if (!event.persisted) {
      return;
    }
    busyRef.current = false;
    setBusyId(null);
    setOutcome(null);
    if (leftForRef.current) {
      onKnownPayment(leftForRef.current);
    }
  });
  useEffect(() => {
    const listener = (event: PageTransitionEvent) => comeBack(event);
    window.addEventListener("pageshow", listener);
    return () => window.removeEventListener("pageshow", listener);
  }, []);

  const unconfirmed = outcome?.refusal?.code === "payment_unconfirmed" ? outcome : null;
  useEffect(() => {
    if (!unconfirmed) {
      return;
    }
    const timer = setTimeout(() => setWaited(unconfirmed), UNCONFIRMED_WAIT_MS);
    return () => clearTimeout(timer);
  }, [unconfirmed]);

  const leaveFor = ({ openUrl, paymentId }: OpenedPage) => {
    leftForRef.current = paymentId;
    // The Back button then comes to this payment, and the page asks what became of it.
    window.history.replaceState(null, "", accountPaymentsHref({ paymentId }));
    window.location.assign(openUrl);
  };

  const pay = async (invoice: InvoiceView, shownMinor: number) => {
    if (busyRef.current) {
      return;
    }
    const { id: invoiceId } = invoice;
    busyRef.current = true;
    setBusyId(invoiceId);
    setOutcome(null);
    const requestId = requestIds.current.get(invoiceId) ?? crypto.randomUUID();
    requestIds.current.set(invoiceId, requestId);
    const answer = await askForPage(invoiceId, requestId);
    if (answer.kind === "page") {
      requestIds.current.delete(invoiceId);
      // The sums can have changed while the answer was on its way.
      const shown = shownRef.current?.find(({ id }) => id === invoiceId);
      const isStillAsked = shown !== undefined && askedOn(shown) === askedOn(invoice);
      if (isStillAsked && answer.page.amountMinor === shownMinor) {
        // It stays busy: the browser is leaving for the payment page.
        leaveFor(answer.page);
        return;
      }
    }
    busyRef.current = false;
    setBusyId(null);
    const on = askedOn(invoice);
    if (answer.kind === "page") {
      setOutcome({ before: invoice, changedMinor: answer.page.amountMinor, invoiceId, on });
      return;
    }
    const { refusal } = answer;
    if (refusal.code === "request_used" || refusal.code === "already_paid") {
      requestIds.current.delete(invoiceId);
    }
    setOutcome({ before: invoice, invoiceId, on, refusal });
    if (refusal.paymentId) {
      onKnownPayment(refusal.paymentId);
    }
  };

  return {
    busyId,
    /** Two minutes have passed since a page could not be confirmed. */
    mayRetry: unconfirmed !== null && waited === unconfirmed,
    /** What the last press on this invoice brought, while the invoice still asks for the same. */
    outcomeOf: (invoice: InvoiceView) =>
      outcome?.invoiceId === invoice.id && outcome.on === askedOn(invoice) ? outcome : null,
    pay,
    /**
     * The sums changed since the last press, so what it brought is gone: it has to be pressed again.
     * Not when the change is their own payment coming in, which they pressed nothing for.
     */
    sumChanged: (invoice: InvoiceView) =>
      outcome?.invoiceId === invoice.id &&
      outcome.on !== askedOn(invoice) &&
      !isOwnPayment(outcome.before, invoice),
  };
}
