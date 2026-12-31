import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useSignedInQuery } from "@/lib/portal/signedInQuery";

export type TripAccessRead = FunctionReturnType<typeof api.customerTripAccess.listForJobCard>;
export type OpenAccess = TripAccessRead["open"][number];
export type TakenAccess = TripAccessRead["taken"][number];

/** Who can open the trip as a customer, and from whom staff took it. Undefined while it loads. */
export function useTripAccess(jobCardId: string): TripAccessRead | undefined {
  return useSignedInQuery(api.customerTripAccess.listForJobCard, { jobCardId });
}
