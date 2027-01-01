import type { Departure } from "@/lib/portal/tripNeeds";

/** The server's own rule for a press comes with each group. An older server sends none: then it is offered. */
const isOffered = (rule: boolean | undefined) => rule !== false;

export const mayChangeGroups = (trip: Pick<Departure, "canChangeGroups">) =>
  isOffered(trip.canChangeGroups);

/** A hotel for one group is that group's, and one that names none is everybody's. */
export const mayChangeHotel = (
  trip: Pick<Departure, "canChangeHotels" | "canChangeTripHotels">,
  { travelBatchId }: { travelBatchId: string | null }
) => isOffered(travelBatchId ? trip.canChangeHotels : trip.canChangeTripHotels);
