import { isoDayFromDisplayDate } from "@/lib/formatDate";
import type { PortalFlightItineraryGroup, PortalPnrListRow } from "../../portalViewTypes";

type Segment = PortalFlightItineraryGroup["segments"][number];

/** What the bookings of a flight group say together. */
interface FlightBooking {
  codes: string[];
  issuedSeats: number;
  state: string;
  statuses: string[];
  totalSeats: number;
}

export interface FlightLine extends Segment {
  /** Not there when no loaded PNR belongs to the group. */
  booking?: FlightBooking;
  clientName: string;
  /** YYYY-MM-DD, or empty when the imported sheet holds no date the app can read. */
  day: string;
  groupName: string;
  groupRoute: string;
  jobCode: string;
}

export interface FlightDay {
  day: string;
  label: string;
  lines: FlightLine[];
}

function issueState({ issuedSeats, statuses, totalSeats }: Omit<FlightBooking, "state">) {
  if (statuses.length === 1) {
    return statuses[0];
  }
  if (issuedSeats === 0) {
    return "Not issued";
  }
  return issuedSeats >= totalSeats ? "Issued" : "Partially Issued";
}

function bookingOf(pnrs: PortalPnrListRow[] | undefined): FlightBooking | undefined {
  if (!pnrs) {
    return;
  }
  const booking = {
    codes: pnrs.map((pnr) => pnr.pnrCode),
    issuedSeats: pnrs.reduce((sum, pnr) => sum + (pnr.issuedSeats ?? 0), 0),
    statuses: [...new Set(pnrs.flatMap((pnr) => pnr.status || []))],
    totalSeats: pnrs.reduce((sum, pnr) => sum + (pnr.totalSeats ?? 0), 0),
  };
  return { ...booking, state: issueState(booking) };
}

/** One line for each flight of each group, with what its PNRs say. */
export function flightLines(
  groups: readonly PortalFlightItineraryGroup[],
  pnrs: readonly PortalPnrListRow[]
): FlightLine[] {
  const pnrsByGroup = new Map<string, PortalPnrListRow[]>();
  for (const pnr of pnrs) {
    if (pnr.flightGroupId) {
      const linked = pnrsByGroup.get(pnr.flightGroupId) ?? [];
      linked.push(pnr);
      pnrsByGroup.set(pnr.flightGroupId, linked);
    }
  }
  return groups.flatMap((group) => {
    const booking = bookingOf(pnrsByGroup.get(group.id));
    return group.segments.map((segment) => ({
      ...segment,
      booking,
      clientName: group.clientName,
      day: isoDayFromDisplayDate(segment.dateLabel) ?? "",
      groupName: group.name,
      groupRoute: group.route,
      jobCode: group.jobCode,
    }));
  });
}

/** The page search and the PNR status filter, over the facts a line shows. */
export function matchFlightLines(
  lines: FlightLine[],
  { search, status }: { search: string; status: string }
): FlightLine[] {
  const wanted = search.trim().toLowerCase();
  return lines.filter((line) => {
    if (status && !line.booking?.statuses.includes(status)) {
      return false;
    }
    const facts = [
      line.airline,
      line.flightNumber,
      line.origin,
      line.destination,
      line.groupName,
      line.groupRoute,
      line.jobCode,
      line.clientName,
      ...(line.booking?.codes ?? []),
    ];
    return !wanted || facts.some((fact) => fact.toLowerCase().includes(wanted));
  });
}

/** Days in order, flights by time. Dates the app cannot read keep the sheet's own words, at the end. */
export function flightDays(lines: FlightLine[]): FlightDay[] {
  const days = new Map<string, FlightDay>();
  for (const line of lines) {
    const label = line.day || line.dateLabel || "No date";
    const entry = days.get(label) ?? { day: line.day, label, lines: [] };
    entry.lines.push(line);
    days.set(label, entry);
  }
  const ordered = [...days.values()].sort((left, right) =>
    (left.day || "9").localeCompare(right.day || "9")
  );
  for (const entry of ordered) {
    entry.lines.sort((left, right) =>
      (left.departTime || "99").localeCompare(right.departTime || "99")
    );
  }
  return ordered;
}
