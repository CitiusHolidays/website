"use client";

import { BedDouble, ChevronLeft, Compass, Plane } from "lucide-react";
import { AnimatePresence, m, useIsPresent } from "motion/react";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { accountPaymentsHref } from "../../lib/account/accountAddress";
import { packForBooking, packForConfirmedTrip } from "../../lib/account/arrivalPack";
import {
  closeAccountTrip,
  openAccountTrip,
  restoreListScroll,
  useAccountAddress,
} from "../../lib/account/useAccountAddress";
import { isRuntimeBoolean, isRuntimeObject, isRuntimeString } from "../../lib/runtimeValues";
import {
  ACCOUNT_CONTAINER_VARIANTS,
  CoverImage,
  EmptyInfoCard,
  ItinerarySnapshot,
  JourneyOverviewCard,
  PastJourneyCard,
  TravelInfoCard,
  TravelInfoPlaceholder,
} from "./AccountUi";
import { ArrivalPackButton } from "./ArrivalPackButton";
import {
  formatAccountAmount,
  formatAccountDateRange,
  getTripDestination,
  getTripNights,
} from "./accountPresentation";
import { TripReminder, useTripReminders } from "./TripReminder";

const NO_JOURNEYS = Object.freeze([]);
const PAID_BOOKING_STATUSES = new Set(["confirmed", "refunded"]);

export function JourneyPaymentCard({ booking, invoice }) {
  if (!PAID_BOOKING_STATUSES.has(booking?.status)) {
    return null;
  }
  const issued = invoice?.status === "issued";
  const preparing = invoice?.status === "preparing";
  return (
    <section
      aria-labelledby="journey-payment-heading"
      className="account-card rounded-2xl p-6 sm:p-7"
    >
      <h3
        className="account-display text-[var(--account-ink)] text-xl"
        id="journey-payment-heading"
      >
        {invoice ? "Payment and invoice" : "Payment"}
      </h3>
      <dl className="mt-4 grid gap-4 border-[var(--account-border)] border-t pt-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-[var(--account-muted)] text-xs">Amount paid</dt>
          <dd className="mt-1 text-[var(--account-ink)] tabular-nums">
            {formatAccountAmount(booking.totalAmount, booking.currency)}
          </dd>
        </div>
        <div>
          <dt className="text-[var(--account-muted)] text-xs">Payment</dt>
          <dd className="mt-1 text-[var(--account-ink)]">
            {booking.status === "refunded" ? "Refunded" : "Received"}
          </dd>
        </div>
        {invoice ? (
          <div>
            <dt className="text-[var(--account-muted)] text-xs">Tax invoice</dt>
            <dd className="mt-1 text-[var(--account-ink)] tabular-nums">
              {issued ? invoice.invoiceNumber : "Being prepared"}
            </dd>
          </div>
        ) : null}
      </dl>
      {issued ? (
        <a
          className="account-focus mt-5 inline-flex min-h-11 items-center rounded-full border border-[var(--account-night)] px-4 font-semibold text-[var(--account-night)] text-sm transition-colors hover:bg-[var(--account-night)] hover:text-white"
          download
          href={invoice.downloadPath}
        >
          Download tax invoice (PDF)
        </a>
      ) : null}
      {preparing ? (
        <p className="mt-5 text-[var(--account-muted)] text-sm leading-6">
          We will email you when your GST tax invoice is ready to download here.
        </p>
      ) : null}
    </section>
  );
}

function JourneyDetail({ booking, hasArrivalPacks, onBack, tripKey }) {
  const { trip, booking: bookingData } = booking;
  const nights = getTripNights(trip);

  return (
    <m.div
      animate="visible"
      className="space-y-8 sm:space-y-10"
      exit={{ opacity: 0, y: 8 }}
      initial="hidden"
      variants={ACCOUNT_CONTAINER_VARIANTS}
    >
      <Button
        className="inline-flex min-h-11 items-center gap-2 font-semibold text-[var(--account-muted)] text-xs uppercase tracking-[0.12em] hover:text-[var(--account-ink)]"
        onClick={onBack}
        surface="account"
        type="button"
      >
        <ChevronLeft size={16} /> Back to journeys
      </Button>

      <section className="relative min-h-[330px] overflow-hidden rounded-2xl bg-[var(--account-night)] sm:min-h-[460px]">
        <CoverImage sizes="100vw" trip={trip} />
        <div className="absolute inset-0 bg-gradient-to-t from-[color-mix(in_srgb,var(--account-night)_92%,transparent)] via-transparent to-black/10" />
        <div className="absolute inset-x-0 bottom-0 p-6 text-white sm:p-9">
          <p className="text-sm text-white/70">{getTripDestination(trip)}</p>
          <h2 className="account-display mt-2 text-4xl sm:text-5xl">{trip.name}</h2>
          <p className="mt-3 text-sm text-white/75">
            {formatAccountDateRange(trip.startDate, trip.endDate)} · {bookingData.travelers}{" "}
            traveler
            {bookingData.travelers === 1 ? "" : "s"}
            {nights ? ` · ${nights} night${nights === 1 ? "" : "s"}` : ""}
          </p>
        </div>
      </section>

      {hasArrivalPacks && packForBooking(booking) ? <ArrivalPackButton tripKey={tripKey} /> : null}
      <JourneyPaymentCard booking={bookingData} invoice={booking.invoice} />
      <ItinerarySnapshot trip={trip} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TravelInfoCard icon={<Plane size={18} />} title="Flights and PNR">
          <TravelInfoPlaceholder kind="flight" trip={trip} />
        </TravelInfoCard>
        <TravelInfoCard icon={<BedDouble size={18} />} title="Accommodation">
          <TravelInfoPlaceholder kind="stay" trip={trip} />
        </TravelInfoCard>
      </div>
    </m.div>
  );
}

async function loadSelectedJourney(bookingId, referenceNow) {
  const query = Number.isFinite(referenceNow) ? `?referenceNow=${referenceNow}` : "";
  const response = await fetch(`/api/account/journeys/${encodeURIComponent(bookingId)}${query}`, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error("Journey details could not be loaded");
  }
  return await response.json();
}

async function loadNextConfirmedTripPage(cursor) {
  const response = await fetch(
    `/api/account/confirmed-trips?cursor=${encodeURIComponent(cursor)}`,
    { headers: { accept: "application/json" } }
  );
  if (!response.ok) {
    throw new Error("Confirmed trips could not be loaded");
  }
  const page = await response.json();
  if (
    !(
      page &&
      isRuntimeObject(page) &&
      Array.isArray(page.page) &&
      isRuntimeString(page.continueCursor) &&
      isRuntimeBoolean(page.isDone)
    )
  ) {
    throw new Error("Confirmed trip response was invalid");
  }
  return page;
}

export function mergeConfirmedTripPackets(current, incoming) {
  const packetsByOffer = new Map();
  for (const packet of [...current, ...incoming]) {
    if (packet?.confirmedOfferId) {
      packetsByOffer.set(packet.confirmedOfferId, packet);
    }
  }
  return [...packetsByOffer.values()].sort((left, right) =>
    right.travelStartDate.localeCompare(left.travelStartDate)
  );
}

function JourneyDetailPending({ error, onBack }) {
  return (
    <div className="account-card rounded-2xl p-6 sm:p-8">
      <Button
        className="inline-flex min-h-11 items-center gap-2 font-semibold text-[var(--account-muted)] text-xs uppercase tracking-[0.12em] hover:text-[var(--account-ink)]"
        onClick={onBack}
        surface="account"
        type="button"
      >
        <ChevronLeft size={16} /> Back to journeys
      </Button>
      <p className="mt-6 text-[var(--account-muted)] text-sm" role={error ? "alert" : "status"}>
        {error || "Loading journey details…"}
      </p>
    </div>
  );
}

function ConfirmedTripPackets({
  hasArrivalPacks,
  hasMore,
  isLoadingMore,
  loadError,
  onLoadMore,
  packets,
  payableJourneyIds,
  referenceNow,
  reminders,
}) {
  const payable = new Set(payableJourneyIds);
  if (!(packets.length || hasMore)) {
    return null;
  }
  return (
    <section aria-labelledby="confirmed-trip-packets-heading">
      <div className="mb-4">
        <h2
          className="account-display text-2xl text-[var(--account-ink)] sm:text-3xl"
          id="confirmed-trip-packets-heading"
        >
          Confirmed trip packet
        </h2>
        <p className="mt-1 text-[var(--account-muted)] text-sm">
          A read-only record of your confirmed travel.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {packets.map((packet) => (
          <article className="account-card rounded-2xl p-6" key={packet.confirmedOfferId}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                {packet.queryCode ? (
                  <p className="text-[var(--account-muted)] text-xs">{packet.queryCode}</p>
                ) : null}
                <h3 className="account-display mt-1 text-2xl text-[var(--account-ink)]">
                  {packet.destination}
                </h3>
                <p className="mt-1 text-[var(--account-muted)] text-xs">
                  {packet.entitlement?.role === "organizer"
                    ? "Organizer access"
                    : "Traveller access"}
                </p>
              </div>
              <span className="rounded-full bg-[var(--account-success-bg)] px-3 py-1.5 font-semibold text-[var(--account-success)] text-xs">
                Confirmed
              </span>
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-4 border-[var(--account-border)] border-t pt-4 text-sm">
              <div>
                <dt className="text-[var(--account-muted)] text-xs">Travel dates</dt>
                <dd className="mt-1 text-[var(--account-ink)]">
                  {formatAccountDateRange(packet.travelStartDate, packet.travelEndDate)}
                </dd>
              </div>
              {packet.confirmedPax === undefined ? null : (
                <div>
                  <dt className="text-[var(--account-muted)] text-xs">Travellers</dt>
                  <dd className="mt-1 text-[var(--account-ink)]">{packet.confirmedPax}</dd>
                </div>
              )}
              <div>
                <dt className="text-[var(--account-muted)] text-xs">Job card</dt>
                <dd className="mt-1 text-[var(--account-ink)]">
                  {packet.jobCode || "In preparation"}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--account-muted)] text-xs">Preparation status</dt>
                <dd className="mt-1 text-[var(--account-ink)]">
                  {packet.jobStatus || "Confirmed offer received"}
                </dd>
              </div>
            </dl>
            {packet.itinerary ? (
              <details className="mt-5 border-[var(--account-border)] border-t pt-4">
                <summary className="cursor-pointer font-medium text-[var(--account-ink)] text-sm">
                  {packet.itinerary.title}
                </summary>
                <p className="mt-3 whitespace-pre-wrap text-[var(--account-muted)] text-sm leading-6">
                  {packet.itinerary.content || "Your frozen itinerary is being finalized."}
                </p>
              </details>
            ) : null}
            {hasArrivalPacks && packForConfirmedTrip(packet, referenceNow) ? (
              <div className="mt-5 border-[var(--account-border)] border-t pt-5">
                <ArrivalPackButton tripKey={packet.tripKey} />
              </div>
            ) : null}
            <TripReminder referenceNow={referenceNow} reminders={reminders} trip={packet} />
            {payable.has(packet.confirmedOfferId) ? (
              <Link
                className="account-focus mt-5 inline-flex min-h-11 items-center rounded-full border border-[var(--account-night)] px-4 font-semibold text-[var(--account-night)] text-sm transition-colors hover:bg-[var(--account-night)] hover:text-white"
                href={accountPaymentsHref({ tripKey: packet.tripKey })}
              >
                Invoices and payments
              </Link>
            ) : null}
            <p className="mt-5 text-[var(--account-muted)] text-xs leading-5">
              This packet reflects the confirmed Citius record and cannot change staff, payment,
              passport, or visa records.
            </p>
          </article>
        ))}
      </div>
      {loadError ? (
        <p className="mt-4 text-[#9b3d32] text-sm" role="alert">
          {loadError}
        </p>
      ) : null}
      {hasMore ? (
        <Button
          aria-busy={isLoadingMore}
          className="mt-5 min-h-11 px-5 font-semibold text-sm"
          disabled={isLoadingMore}
          onClick={onLoadMore}
          surface="account"
          type="button"
        >
          {isLoadingMore ? "Loading confirmed trips…" : "Load more confirmed trips"}
        </Button>
      ) : null}
    </section>
  );
}

function JourneyOverview({
  brokenLink,
  cancelledBookings,
  confirmedTrips,
  confirmedTripsHasMore,
  confirmedTripsLoadError,
  confirmedTripsLoading,
  hasArrivalPacks,
  onLoadMoreConfirmedTrips,
  onOpenBooking,
  pastBookings,
  referenceNow,
  reminders,
  payableJourneyIds,
  upcomingBookings,
}) {
  const [primaryJourney] = upcomingBookings;
  return (
    <m.div
      animate="visible"
      className="space-y-10 sm:space-y-12"
      exit={{ opacity: 0, y: 8 }}
      initial="hidden"
      key="journey-overview"
      variants={ACCOUNT_CONTAINER_VARIANTS}
    >
      {brokenLink ? (
        <p
          className="account-card rounded-2xl px-5 py-4 text-[var(--account-ink)] text-sm leading-6"
          role="status"
        >
          This link does not open a trip in your account. Your own trips are below. If you use more
          than one email address with us, sign in with the one the trip was booked under.
        </p>
      ) : null}
      <ConfirmedTripPackets
        hasArrivalPacks={hasArrivalPacks}
        hasMore={confirmedTripsHasMore}
        isLoadingMore={confirmedTripsLoading}
        loadError={confirmedTripsLoadError}
        onLoadMore={onLoadMoreConfirmedTrips}
        packets={confirmedTrips}
        payableJourneyIds={payableJourneyIds}
        referenceNow={referenceNow}
        reminders={reminders}
      />
      <section aria-labelledby="upcoming-journey-heading">
        <div className="mb-4 flex items-end justify-between gap-4">
          <h2
            className="account-display text-2xl text-[var(--account-ink)] sm:text-3xl"
            id="upcoming-journey-heading"
          >
            Upcoming journey
          </h2>
          {upcomingBookings.length > 1 ? (
            <span className="text-[var(--account-muted)] text-xs">
              {upcomingBookings.length} journeys
            </span>
          ) : null}
        </div>

        {primaryJourney ? (
          <div className="space-y-4">
            <JourneyOverviewCard
              booking={primaryJourney}
              onOpen={onOpenBooking}
              tripKey={primaryJourney.tripKey}
            />
            {upcomingBookings.length > 1 ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {upcomingBookings.slice(1).map((booking) => (
                  <PastJourneyCard
                    booking={booking}
                    key={booking.booking.id}
                    onOpen={onOpenBooking}
                    tripKey={booking.tripKey}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <EmptyInfoCard
            icon={<Compass size={21} />}
            text="When you book your next trip with Citius, its dates and itinerary will appear here."
            title="No upcoming trips"
          />
        )}
      </section>

      {primaryJourney ? (
        <section aria-label="Upcoming journey travel details" className="grid gap-4 lg:grid-cols-2">
          <TravelInfoCard icon={<Plane size={18} />} title="Flights and PNR">
            <TravelInfoPlaceholder kind="flight" trip={primaryJourney.trip} />
          </TravelInfoCard>
          <TravelInfoCard icon={<BedDouble size={18} />} title="Accommodation">
            <TravelInfoPlaceholder kind="stay" trip={primaryJourney.trip} />
          </TravelInfoCard>
        </section>
      ) : null}

      <section aria-labelledby="past-journeys-heading">
        <div className="mb-4 flex items-end justify-between gap-4">
          <h2
            className="account-display text-2xl text-[var(--account-ink)] sm:text-3xl"
            id="past-journeys-heading"
          >
            Past journeys
          </h2>
          <span className="text-[var(--account-muted)] text-xs">{pastBookings.length}</span>
        </div>
        {pastBookings.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pastBookings.map((booking) => (
              <PastJourneyCard
                booking={booking}
                key={booking.booking.id}
                onOpen={onOpenBooking}
                tripKey={booking.tripKey}
              />
            ))}
          </div>
        ) : (
          <p className="border-[var(--account-border)] border-t py-5 text-[var(--account-muted)] text-sm">
            Completed trips appear here.
          </p>
        )}
      </section>

      {cancelledBookings.length > 0 ? (
        <section aria-labelledby="cancelled-journeys-heading">
          <h2
            className="mb-4 font-semibold text-[var(--account-muted)] text-xs uppercase tracking-[0.16em]"
            id="cancelled-journeys-heading"
          >
            Cancelled journeys
          </h2>
          <div className="grid gap-4 opacity-70 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {cancelledBookings.map((booking) => (
              <PastJourneyCard
                booking={booking}
                key={booking.booking.id}
                onOpen={onOpenBooking}
                tripKey={booking.tripKey}
              />
            ))}
          </div>
        </section>
      ) : null}
    </m.div>
  );
}

function openTripFromEvent(event) {
  const { tripKey } = event.currentTarget.dataset;
  if (tripKey) {
    openAccountTrip(tripKey);
  }
}

/** Loads one trip and shows it. The parent keys this by trip, so a late answer has nowhere to go. */
function SelectedJourney({ bookingId, hasArrivalPacks, loadJourneyDetail, referenceNow, tripKey }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  // A trip that is leaving the screen stays as it was, whatever its answer says.
  const isPresent = useIsPresent();
  const load = useEffectEvent(() => loadJourneyDetail(bookingId, referenceNow));
  const settle = useEffectEvent((loaded, message) => {
    if (isPresent) {
      setDetail(loaded);
      setError(message);
    }
  });
  useEffect(() => {
    const show = async () => {
      try {
        const loaded = await load();
        settle(loaded, loaded ? "" : "Journey details are no longer available.");
      } catch {
        settle(null, "Journey details could not be loaded. Please try again.");
      }
    };
    show();
  }, []);
  return detail ? (
    <JourneyDetail
      booking={detail}
      hasArrivalPacks={hasArrivalPacks}
      onBack={closeAccountTrip}
      tripKey={tripKey}
    />
  ) : (
    <JourneyDetailPending error={error} onBack={closeAccountTrip} />
  );
}

/** A trip opens at its top. Going back puts the keyboard on the card the trip was opened from. */
function useTripFocus(tripKey) {
  const shown = useRef(tripKey);
  useEffect(() => {
    const previous = shown.current;
    shown.current = tripKey;
    if (previous === tripKey) {
      return;
    }
    if (tripKey) {
      window.scrollTo({ behavior: "instant", top: 0 });
      document.getElementById("account-main")?.focus({ preventScroll: true });
      return;
    }
    document.querySelector(`[data-trip-key="${previous}"]`)?.focus({ preventScroll: true });
  }, [tripKey]);
}

const NO_REMINDERS = Object.freeze({ available: false, phone: null, tripsOn: [] });

export function AccountJourneysPanel({
  upcomingBookings,
  pastBookings,
  cancelledBookings = [],
  confirmedTrips = [],
  confirmedTripsCursor = "",
  confirmedTripsDone = true,
  hasArrivalPacks = false,
  initialQuery = "",
  reminders,
  payableJourneyIds = NO_JOURNEYS,
  referenceNow,
  loadJourneyDetail = loadSelectedJourney,
  loadConfirmedTripsPage = loadNextConfirmedTripPage,
}) {
  const { hasTrip, tripKey } = useAccountAddress(initialQuery);
  const tripReminders = useTripReminders(reminders ?? NO_REMINDERS);
  const selected = [...upcomingBookings, ...pastBookings, ...cancelledBookings].find(
    (item) => tripKey && item.tripKey === tripKey
  );
  useTripFocus(selected ? tripKey : null);
  const [loadedConfirmedTrips, setLoadedConfirmedTrips] = useState(() =>
    mergeConfirmedTripPackets([], confirmedTrips)
  );
  const confirmedTripCursor = useRef(confirmedTripsCursor);
  const [confirmedTripDone, setConfirmedTripDone] = useState(confirmedTripsDone);
  const [confirmedTripsLoading, setConfirmedTripsLoading] = useState(false);
  const [confirmedTripsLoadError, setConfirmedTripsLoadError] = useState("");
  const loadMoreConfirmedTrips = async () => {
    const cursor = confirmedTripCursor.current;
    if (confirmedTripsLoading || confirmedTripDone || !cursor) {
      return;
    }
    setConfirmedTripsLoading(true);
    setConfirmedTripsLoadError("");
    try {
      const page = await loadConfirmedTripsPage(cursor);
      setLoadedConfirmedTrips((current) => mergeConfirmedTripPackets(current, page.page));
      confirmedTripCursor.current = page.continueCursor;
      setConfirmedTripDone(page.isDone);
    } catch {
      setConfirmedTripsLoadError("More confirmed trips could not be loaded. Please try again.");
    }
    setConfirmedTripsLoading(false);
  };

  let content = (
    <JourneyOverview
      brokenLink={hasTrip}
      cancelledBookings={cancelledBookings}
      confirmedTrips={loadedConfirmedTrips}
      confirmedTripsHasMore={!confirmedTripDone}
      confirmedTripsLoadError={confirmedTripsLoadError}
      confirmedTripsLoading={confirmedTripsLoading}
      hasArrivalPacks={hasArrivalPacks}
      key="journey-overview"
      onLoadMoreConfirmedTrips={loadMoreConfirmedTrips}
      onOpenBooking={openTripFromEvent}
      pastBookings={pastBookings}
      payableJourneyIds={payableJourneyIds}
      referenceNow={referenceNow}
      reminders={tripReminders}
      upcomingBookings={upcomingBookings}
    />
  );
  if (selected) {
    content = (
      <SelectedJourney
        bookingId={selected.booking.id}
        hasArrivalPacks={hasArrivalPacks}
        key={tripKey}
        loadJourneyDetail={loadJourneyDetail}
        referenceNow={referenceNow}
        tripKey={tripKey}
      />
    );
  }

  // While a closed trip fades out it still takes up room above the list, so the list finds its place
  // once the trip is gone.
  const handleExitComplete = () => {
    if (!selected) {
      restoreListScroll();
    }
  };

  return (
    <AnimatePresence initial={false} mode="sync" onExitComplete={handleExitComplete}>
      {content}
    </AnimatePresence>
  );
}
