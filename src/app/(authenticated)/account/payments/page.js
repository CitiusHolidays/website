import { anyApi } from "convex/server";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { fetchAuthQuery, getToken, requireAuth } from "@/lib/auth-server";
import { captureRequestReferenceNow } from "@/lib/requestReferenceTime";
import { isRuntimeString } from "@/lib/runtimeValues";
import PaymentsClient from "./page.client.js";

// A customer's own invoices: read for the signed-in identity on every request, never from a cache.
export const instant = false;

const PATH = "/account/payments";
const textOf = (value) => (isRuntimeString(value) && value ? value : null);

/**
 * What the caller may see here, read once for the page and its title. Anyone who does not organize
 * the trip gets the page that does not exist, title and all (docs/CUSTOMER_PAYMENTS.md).
 */
const loadPayments = cache(async (paymentId, tripId) => {
  await connection();
  let returnPath = PATH;
  if (paymentId) {
    returnPath = `${PATH}?payment=${encodeURIComponent(paymentId)}`;
  } else if (tripId) {
    returnPath = `${PATH}?trip=${encodeURIComponent(tripId)}`;
  }
  const authOptions = { token: await getToken() };
  const { user } = await requireAuth("/account", authOptions, { returnPath });
  const referenceNow = captureRequestReferenceNow();
  const [journeys, payment] = await Promise.all([
    fetchAuthQuery(anyApi.customerPayments.listMyJourneys, {}, authOptions),
    paymentId
      ? fetchAuthQuery(
          anyApi.customerPayments.getMyPayment,
          { paymentId, referenceNow },
          authOptions
        )
      : null,
  ]);
  if (paymentId && !payment) {
    notFound();
  }
  const only = journeys.length === 1 ? journeys[0].journeyId : null;
  const journeyId = payment?.journeyId ?? tripId ?? only;
  const invoices = journeyId
    ? await fetchAuthQuery(
        anyApi.customerPayments.listMyInvoices,
        { journeyId, referenceNow },
        authOptions
      )
    : null;
  if (!(invoices || payment) && (journeyId || journeys.length === 0)) {
    notFound();
  }
  return {
    initialInvoices: invoices,
    /** Its news is what they came back for, so it stands on top. */
    invoiceIdOfPayment: payment?.invoiceId ?? null,
    journey: journeys.find((one) => one.journeyId === journeyId) ?? null,
    journeyId,
    journeys,
    paymentId,
    referenceNow,
    returnPath,
    user,
  };
});

async function read(searchParams) {
  const query = (await searchParams) ?? {};
  return await loadPayments(textOf(query.payment), textOf(query.trip));
}

export async function generateMetadata({ searchParams } = {}) {
  await read(searchParams);
  return {
    description: "The invoices of your trip and what is still due.",
    robots: { follow: false, index: false },
    title: "Payments",
  };
}

/**
 * `trip` is a journey's id and `payment` one of its payments, where Cashfree sends the browser back
 * to. Without either, it is the only trip, or a choice of them.
 */
export default async function PaymentsPage({ searchParams } = {}) {
  return <PaymentsClient {...(await read(searchParams))} />;
}
