import { anyApi } from "convex/server";
import {
  type ArrivalPack,
  arrivalPackFileName,
  type BookedTrip,
  type ConfirmedTrip,
  packForBooking,
  packForConfirmedTrip,
} from "@/lib/account/arrivalPack";
import { renderArrivalPack } from "@/lib/account/arrivalPackDocument";
import { tripKeyFor } from "@/lib/account/tripKey.server";
import { fetchAuthQuery, getToken } from "@/lib/auth-server";
import { withApiRequestLogging } from "@/lib/observability/api-log";
import { resolveOperationalControl } from "@/lib/operationalControls/runtimeService";

const ROUTE = "/api/account/trips/[tripKey]/arrival-pack";
const PRIVATE = { "cache-control": "private, no-store" };
const PAGE_SIZE = 20;
const MAX_PAGES = 25;

interface ConfirmedPage {
  continueCursor: string;
  isDone: boolean;
  page: (ConfirmedTrip & { confirmedOfferId: string })[];
}

const refuse = (error: string, status: number) =>
  Response.json({ error }, { headers: PRIVATE, status });

/** Looks only through the caller's own trips as the Account reads them now, so lost access is final. */
async function findPack(tripKey: string, token: string, now: number): Promise<ArrivalPack | null> {
  const { summaries } = await fetchAuthQuery(
    anyApi.bookings.getMyJourneySummaries,
    { referenceNow: now },
    { token }
  );
  const booked = summaries.find(
    ({ booking }: { booking: { id: string } }) => tripKeyFor(booking.id) === tripKey
  );
  if (booked) {
    const detail: BookedTrip | null = await fetchAuthQuery(
      anyApi.bookings.getMyJourneyDetail,
      { bookingId: booked.booking.id, referenceNow: now },
      { token }
    );
    return detail && packForBooking(detail);
  }
  let cursor: string | null = null;
  for (let read = 0; read < MAX_PAGES; read += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page is asked for with the last one's cursor
    const page: ConfirmedPage = await fetchAuthQuery(
      anyApi.customerConfirmedTrips.getMyConfirmedTripPackets,
      { paginationOpts: { cursor, numItems: PAGE_SIZE } },
      { token }
    );
    const trip = page.page.find((row) => tripKeyFor(row.confirmedOfferId) === tripKey);
    if (trip) {
      return packForConfirmedTrip(trip, now);
    }
    if (page.isDone) {
      return null;
    }
    cursor = page.continueCursor;
  }
  return null;
}

async function downloadPack(context: RouteContext<"/api/account/trips/[tripKey]/arrival-pack">) {
  const token = await getToken();
  if (!token) {
    return refuse("Authentication required", 401);
  }
  const { tripKey } = await context.params;
  const now = Date.now();
  let pack: ArrivalPack | null;
  try {
    const { enabled } = await resolveOperationalControl("customer.arrival_pack");
    pack = enabled ? await findPack(tripKey, token, now) : null;
  } catch {
    return refuse("The Arrival Pack could not be made. Please try again.", 503);
  }
  if (!pack) {
    return refuse("There is no Arrival Pack for this trip in your account.", 404);
  }
  return new Response(renderArrivalPack(pack, now), {
    headers: {
      ...PRIVATE,
      "content-disposition": `attachment; filename="${arrivalPackFileName(pack)}"`,
      "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
      "content-type": "text/html; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function GET(
  request: Request,
  context: RouteContext<"/api/account/trips/[tripKey]/arrival-pack">
) {
  return await withApiRequestLogging(request, ROUTE, () => downloadPack(context));
}
