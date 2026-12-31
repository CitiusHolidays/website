import { isRuntimeString } from "../runtimeValues";

const ACCOUNT_TABS = new Set(["journeys", "profile", "settings"]);
const TRIP_KEY = /^[A-Za-z0-9_-]{22}$/;

/**
 * What an Account address asks for. A trip belongs to the Journeys tab, and `hasTrip` stays true
 * for a trip value that cannot be real, so the page can say the link does not work.
 */
export function readAccountAddress(query) {
  const params = new URLSearchParams(query);
  const tab = params.get("tab");
  const trip = params.get("trip");
  const isElsewhere = ACCOUNT_TABS.has(tab) && tab !== "journeys";
  if (isElsewhere) {
    return { hasTrip: false, tab, tripKey: null };
  }
  return {
    hasTrip: trip !== null,
    tab: "journeys",
    tripKey: isRuntimeString(trip) && TRIP_KEY.test(trip) ? trip : null,
  };
}

export function accountHref({ tab = "journeys", tripKey = null } = {}) {
  if (tripKey) {
    return `/account?trip=${tripKey}`;
  }
  return tab === "journeys" ? "/account" : `/account?tab=${tab}`;
}
