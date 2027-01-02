import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { type Departure, mayReadPassports } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";

/** One person, live. Null when they are gone or not for this reader. */
export const usePerson = (id: string) =>
  useQuery(api.crm.travellers.getListRow, { travellerId: id });

/** Their visa record, live, for whoever may see visas. */
export function useVisaRecord(travellerId: string) {
  const { reader } = useOperations();
  return useQuery(api.crm.visa.getForTraveller, reader.seesVisas ? { travellerId } : "skip");
}

/**
 * What the server says of the end of their passport, and what this reader may do about it, live. Null for
 * whoever reads no passports of this trip, and where none is saved.
 */
export function usePassportOffer(travellerId: string, trip: Departure) {
  const { reader, today } = useOperations();
  const mayRead = mayReadPassports(trip, reader);
  const offer = useQuery(
    api.crm.passportCheck.getPassportChoices,
    mayRead ? { today, travellerId } : "skip"
  );
  return mayRead ? offer : null;
}
