import type { Doc } from "../_generated/dataModel";

/**
 * Who still goes on the trip. In a file of its own because every sign-in reads it
 * (`authSync` > Sacred Bharat stamps), so it must not bring in the CRM's own code.
 */
export const isTravelling = (
  traveller: Pick<Doc<"travellers">, "cancellation" | "lastMinuteDrop">
) => !(traveller.cancellation || traveller.lastMinuteDrop);
