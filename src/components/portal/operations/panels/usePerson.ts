import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useOperations } from "../operationsContext";

/** One person, live. Null when they are gone or not for this reader. */
export const usePerson = (id: string) =>
  useQuery(api.crm.travellers.getListRow, { travellerId: id });

/** Their visa record, live, for whoever may see visas. */
export function useVisaRecord(travellerId: string) {
  const { reader } = useOperations();
  return useQuery(api.crm.visa.getForTraveller, reader.seesVisas ? { travellerId } : "skip");
}
