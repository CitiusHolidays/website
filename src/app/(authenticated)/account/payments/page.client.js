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
import { logout } from "@/lib/auth-client";

const CLOCK_MS = 60_000;

/** The invoices as they are now, from the server's first answer until the live one is there. */
function useInvoices(journeyId, initial, initialNow) {
  const router = useRouter();
  const { isAuthenticated } = useConvexAuth();
  const [referenceNow, setReferenceNow] = useState(initialNow);
  const [held, setHeld] = useState(initial);
  useEffect(() => {
    const timer = setInterval(() => setReferenceNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  const live = useQuery(
    api.customerPayments.listMyInvoices,
    journeyId && isAuthenticated ? { journeyId, referenceNow } : "skip"
  );
  if (live && live !== held) {
    setHeld(live);
  }
  const closed = live === null && initial !== null;
  useEffect(() => {
    if (closed) {
      // Switched off, or no longer theirs: the server decides what is left to see.
      router.refresh();
    }
  }, [closed, router]);
  return closed ? null : held;
}

function TripChoice({ journeys }) {
  return (
    <ul className="grid gap-4">
      {journeys.map(({ destination, journeyId, travelEndDate, travelStartDate }) => (
        <li key={journeyId}>
          <Link
            className="account-card account-focus flex min-h-16 items-center justify-between gap-4 rounded-2xl p-5"
            href={`/account/payments?trip=${encodeURIComponent(journeyId)}`}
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
  const openTab = (tab) => router.push(`/account?tab=${tab}`);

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
