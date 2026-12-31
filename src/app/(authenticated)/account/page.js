import { anyApi } from "convex/server";
import { connection } from "next/server";
import AccountIdentityReview from "@/components/account/AccountIdentityReview";
import { accountHref, readAccountAddress } from "@/lib/account/accountAddress";
import { withConfirmedTripKeys, withTripKeys } from "@/lib/account/tripKey.server";
import { fetchAuthMutation, fetchAuthQuery, getToken, requireAuth } from "@/lib/auth-server";
import { resolveOperationalControl } from "@/lib/operationalControls/runtimeService";
import { captureRequestReferenceNow } from "@/lib/requestReferenceTime";
import AccountClient from "./page.client.js";

// Account data is identity-scoped and must be resolved from request headers on every request.
export const instant = false;

export const metadata = {
  description: "Manage your bookings and profile settings.",
  title: "My Account",
};

/** The Account opens without the download when its switch cannot be read. */
async function arrivalPacksAreOn() {
  try {
    return (await resolveOperationalControl("customer.arrival_pack")).enabled;
  } catch {
    return false;
  }
}

/** Without an answer the Account opens and shows no reminders. */
async function loadReminders(referenceNow, authOptions) {
  try {
    return await fetchAuthQuery(
      anyApi.customerTripReminders.getMine,
      { referenceNow },
      authOptions
    );
  } catch {
    return null;
  }
}

export default async function AccountPage({ searchParams } = {}) {
  // Account data is identity-scoped. Explicitly wait for a real request so a
  // Cache Components shell can never be reused across customer sessions.
  await connection();
  const query = (await searchParams) ?? {};
  const initialQuery = new URLSearchParams(
    Object.entries(query).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]]))
  ).toString();
  const address = readAccountAddress(initialQuery);
  const token = await getToken();
  const authOptions = { token };
  // A signed-out visitor comes back to the tab or trip they asked for after signing in.
  const returnPath = accountHref(address);
  const { user } = await requireAuth("/account", authOptions, { returnPath });
  // Commit a conflict/quarantine result before any later mutation could throw
  // and roll its transaction back.
  const identityLink = await fetchAuthMutation(
    anyApi.userProfiles.establishMyIdentity,
    {},
    authOptions
  );
  if (identityLink.status !== "linked") {
    // Retrying cannot fix a conflict, so show a way to reach the team instead of an error page.
    return <AccountIdentityReview />;
  }
  await fetchAuthMutation(anyApi.userProfiles.ensureMyProfile, {}, authOptions);
  const referenceNow = captureRequestReferenceNow();
  const [journeys, confirmedTripPage, hasArrivalPacks, reminders, payableJourneys, phoneMessages] =
    await Promise.all([
      fetchAuthQuery(anyApi.bookings.getMyJourneySummaries, { referenceNow }, authOptions),
      fetchAuthQuery(
        anyApi.customerConfirmedTrips.getMyConfirmedTripPackets,
        { paginationOpts: { cursor: null, numItems: 20 } },
        authOptions
      ),
      arrivalPacksAreOn(),
      loadReminders(referenceNow, authOptions),
      // Both are empty while their switch in Live Feature Controls is off.
      fetchAuthQuery(anyApi.customerPayments.listMyJourneys, {}, authOptions),
      fetchAuthQuery(
        anyApi.customerPhoneAgreements.getMine,
        { phone: user.phoneNumber ?? "" },
        authOptions
      ),
    ]);

  return (
    <AccountClient
      confirmedTripPage={withConfirmedTripKeys(confirmedTripPage)}
      hasArrivalPacks={hasArrivalPacks}
      initialQuery={initialQuery}
      journeys={withTripKeys(journeys)}
      payableJourneyIds={payableJourneys.map(({ journeyId }) => journeyId)}
      phoneMessages={phoneMessages !== null}
      portalUnauthorized={query.portal === "unauthorized"}
      reminders={reminders}
      user={user}
    />
  );
}
