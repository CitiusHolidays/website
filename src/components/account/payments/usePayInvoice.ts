import { useEffect, useRef, useState } from "react";
import { askForPage } from "./paymentRequests";
import type { OpenedPage, Refusal } from "./paymentView";

/** How long an earlier page that nobody could confirm is left alone, as the server asks. */
const UNCONFIRMED_WAIT_MS = 2 * 60_000;

interface Outcome {
  /** The page asks for another amount than the button said: shown before it is opened. */
  changedPage?: OpenedPage;
  invoiceId: string;
  refusal?: Refusal;
}

/**
 * Pay, for one invoice at a time. Each press has an id that is kept until a page opened, so a lost
 * answer or a second press gets the same page. A code that says so starts a new one.
 */
export function usePayInvoice({
  onKnownPayment,
}: {
  /** The server named a payment of ours to look at. */
  onKnownPayment: (paymentId: string) => void;
}) {
  const requestIds = useRef(new Map<string, string>());
  const busyRef = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [waited, setWaited] = useState<Outcome | null>(null);

  // Back from Cashfree, a browser can show this page as it was left, with its button still busy.
  useEffect(() => {
    const comeBack = (event: PageTransitionEvent) => {
      if (event.persisted) {
        busyRef.current = false;
        setBusyId(null);
      }
    };
    window.addEventListener("pageshow", comeBack);
    return () => window.removeEventListener("pageshow", comeBack);
  }, []);

  const unconfirmed = outcome?.refusal?.code === "payment_unconfirmed" ? outcome : null;
  useEffect(() => {
    if (!unconfirmed) {
      return;
    }
    const timer = setTimeout(() => setWaited(unconfirmed), UNCONFIRMED_WAIT_MS);
    return () => clearTimeout(timer);
  }, [unconfirmed]);

  const open = (invoiceId: string, page: OpenedPage) => {
    requestIds.current.delete(invoiceId);
    // The Back button then comes to this payment, and the page asks what became of it.
    window.history.replaceState(
      null,
      "",
      `/account/payments?payment=${encodeURIComponent(page.paymentId)}`
    );
    window.location.assign(page.openUrl);
  };

  const pay = async (invoiceId: string, shownMinor: number) => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusyId(invoiceId);
    setOutcome(null);
    const requestId = requestIds.current.get(invoiceId) ?? crypto.randomUUID();
    requestIds.current.set(invoiceId, requestId);
    const answer = await askForPage(invoiceId, requestId);
    if (answer.kind === "page" && answer.page.amountMinor === shownMinor) {
      // It stays busy: the browser is leaving for the payment page.
      open(invoiceId, answer.page);
      return;
    }
    busyRef.current = false;
    setBusyId(null);
    if (answer.kind === "page") {
      setOutcome({ changedPage: answer.page, invoiceId });
      return;
    }
    const { refusal } = answer;
    if (refusal.code === "request_used" || refusal.code === "already_paid") {
      requestIds.current.delete(invoiceId);
    }
    setOutcome({ invoiceId, refusal });
    if (refusal.paymentId) {
      onKnownPayment(refusal.paymentId);
    }
  };

  return {
    busyId,
    /** Two minutes have passed since a page could not be confirmed. */
    mayRetry: unconfirmed !== null && waited === unconfirmed,
    open,
    outcome,
    pay,
  };
}
