"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth, useQuery } from "convex/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AccountHeader } from "@/components/account/AccountSidebar";
import { formatAccountDateRange } from "@/components/account/accountPresentation";
import { InvoicePayments } from "@/components/account/payments/InvoicePayments";
import { accountHref, accountPaymentsHref } from "@/lib/account/accountAddress";
import { logout } from "@/lib/auth-client";

const CLOCK_MS = 60_000;

/**
 * The invoices of the trip in the address, as the server last gave them: with the page, or live. An
 * answer counts only for the trip and the page it came for, so another trip's never stands in.
 */
function useInvoices(journeyId, initial, initialNow) {
  const router = useRouter();
  const { isAuthenticated } = useConvexAuth();
  const [referenceNow, setReferenceNow] = useState(initialNow);
  const [last, setLast] = useState({ initial, invoices: initial, journeyId });
  useEffect(() => {
    const timer = setInterval(() => setReferenceNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  const live = useQuery(
    api.customerPayments.listMyInvoices,
    journeyId && isAuthenticated ? { journeyId, referenceNow } : "skip"
  );
  const kept = last.journeyId === journeyId && last.initial === initial ? last.invoices : initial;
  const invoices = live === undefined ? kept : live;
  if (last.journeyId !== journeyId || last.initial !== initial || last.invoices !== invoices) {
    setLast({ initial, invoices, journeyId });
  }
  const closed = live === null && initial !== null;
  useEffect(() => {
    if (closed) {
      // Switched off, or no longer theirs: the server decides what is left to see.
      router.refresh();
    }
  }, [closed, router]);
  return invoices;
}

function TripChoice({ journeys }) {
  return (
    <ul className="grid gap-4">
      {journeys.map(({ destination, journeyId, travelEndDate, travelStartDate, tripKey }) => (
        <li key={journeyId}>
          <Link
            className="account-card account-focus flex min-h-16 items-center justify-between gap-4 rounded-2xl p-5"
            href={accountPaymentsHref({ tripKey })}
          >
            <span className="min-w-0">
              <span className="account-display block text-[var(--account-ink)] text-xl">
                {destination || "Your trip"}
              </span>
              <span className="mt-1 block text-[var(--account-muted)] text-sm">
                {formatAccountDateRange(travelStartDate, travelEndDate)}
              </span>
            </span>
            <ChevronRight aria-hidden className="shrink-0" size={18} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function PaymentsClient({
  initialInvoices,
  invoiceIdOfPayment,
  journey,
  journeyId,
  journeys,
  paymentId,
  referenceNow,
  returnPath,
  user,
}) {
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const invoices = useInvoices(journeyId, initialInvoices, referenceNow);
  const signOut = async () => {
    setIsLoggingOut(true);
    try {
      await logout();
      window.location.href = "/";
    } catch {
      setIsLoggingOut(false);
    }
  };
  const openTab = (tab) => router.push(accountHref({ tab }));

  return (
    <div className="account-shell min-h-screen pb-24 md:pb-0">
      <a
        className="account-focus fixed top-3 left-3 z-[100] -translate-y-24 rounded-sm bg-[var(--account-surface)] px-4 py-2 font-semibold text-[var(--account-ink)] shadow-lg transition-transform focus:translate-y-0"
        href="#account-main"
      >
        Skip to main content
      </a>
      <AccountHeader
        activeTab="journeys"
        isLoggingOut={isLoggingOut}
        onLogout={signOut}
        onTabChange={openTab}
        user={user}
      />
      <main
        className="mx-auto max-w-3xl scroll-mt-24 px-5 py-8 outline-none sm:px-8 sm:py-10 lg:py-12"
        id="account-main"
        tabIndex={-1}
      >
        <Link
          className="account-focus inline-flex min-h-11 items-center gap-2 font-semibold text-[var(--account-muted)] text-sm hover:text-[var(--account-ink)]"
          href="/account"
        >
          <ChevronLeft aria-hidden size={16} /> Back to your trips
        </Link>
        <h1 className="account-display mt-4 text-3xl text-[var(--account-ink)] leading-tight sm:text-4xl">
          {journey?.destination ? `Payments for ${journey.destination}` : "Payments"}
        </h1>
        <p className="mt-2 mb-8 text-[var(--account-muted)] text-sm">
          {journey ? formatAccountDateRange(journey.travelStartDate, journey.travelEndDate) : ""}
          {journeyId ? "" : "Choose the trip you want to see."}
        </p>
        {journeyId ? (
          <InvoicePayments
            firstId={invoiceIdOfPayment}
            invoices={invoices}
            // Nothing a person did or read on one trip or payment goes along to the next.
            key={`${journeyId} ${paymentId}`}
            name={user.name || "Customer"}
            paymentId={paymentId}
            returnPath={returnPath}
          />
        ) : (
          <TripChoice journeys={journeys} />
        )}
      </main>
    </div>
  );
}
