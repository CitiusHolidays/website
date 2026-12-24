"use client";

import { api } from "@convex/_generated/api";
import { Select } from "@/components/portal/PortalModalForm";
import { flightChoices, flightHelp, flightWords, pnrFlightLine } from "@/lib/portal/bookingFlights";
import { applyFlightLink } from "@/lib/portal/entityModalLinks";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";

/** Two short lines, so two flights on one day differ where the eye lands first. */
function FlightLabel({ flight }) {
  const { departs, goes } = flightWords(flight);
  return (
    <span className="block min-w-0 py-0.5 text-left leading-5">
      <span className="block font-medium tabular-nums">{departs}</span>{" "}
      <span className="block text-[length:var(--portal-meta-size)] text-brand-muted">{goes}</span>
    </span>
  );
}

/** The flight a PNR books, one of its Job Card's imported itineraries. `booking` is undefined while it loads. */
export function FlightField({ booking, form, patchForm }) {
  const { flightGroupId = "" } = form;
  const choices = flightChoices(booking, form);
  const chosen = choices.find(({ value }) => value === flightGroupId);
  const chooseFlight = (id) => patchForm(applyFlightLink(form, booking?.flights ?? [], id));
  return (
    <div className="col-span-full min-w-0">
      <Select
        // Another group's flight is not this person's to change, and the server would refuse it.
        disabled={Boolean(chosen?.flight && chosen.disabled)}
        fieldKey="flightGroupId"
        help={flightHelp(booking, flightGroupId)}
        label="Flight"
        onChange={chooseFlight}
        options={choices.map(({ disabled, flight, label, value }) => ({
          disabled,
          label: flight ? <FlightLabel flight={flight} /> : label,
          value,
        }))}
        value={flightGroupId}
      />
    </div>
  );
}

/** The flights of the chosen Job Card, read only while this field is on screen. */
export function EntityModalFlightSelect({ form, patchForm }) {
  const { entityId, jobCardId } = form;
  const booking = useQuery(
    api.crm.ticketing.listBookingFlights,
    jobCardId ? { jobCardId, pnrId: entityId || undefined } : "skip"
  );
  return <FlightField booking={booking} form={form} patchForm={patchForm} />;
}

/** The PNR of a ticket or seat, with the flight it books under it. */
export function EntityModalPnrSelect({ form, handlePnrSelect, pnrOptions }) {
  const { jobCardId, pnrId } = form;
  const chosen = Boolean(jobCardId && pnrId);
  const booking = useQuery(
    api.crm.ticketing.listBookingFlights,
    chosen ? { jobCardId, pnrId } : "skip"
  );
  return (
    <Select
      fieldKey="pnrId"
      help={chosen && <span className="whitespace-pre-line">{pnrFlightLine(booking)}</span>}
      label="PNR"
      onChange={handlePnrSelect}
      options={pnrOptions}
      value={pnrId}
    />
  );
}
