import { Badge } from "../portalWorkspaceListUi";

const STATE_TONES = new Map([
  ["Blocked", "gray"],
  ["Issued", "green"],
  ["Partially Issued", "blue"],
]);

interface BookingBadgeProps {
  codes: readonly string[];
  issuedSeats: number;
  state: string;
  totalSeats: number;
}

/** How far a booking's seats are issued, the same in the flight schedule and on the PNR itself. */
export function BookingBadge({ codes, issuedSeats, state, totalSeats }: BookingBadgeProps) {
  return (
    <Badge
      label={state}
      meaning={`${state}: ${issuedSeats} of ${totalSeats} seats issued on PNR ${codes.join(", ")}`}
      tone={STATE_TONES.get(state) ?? "gray"}
    />
  );
}
