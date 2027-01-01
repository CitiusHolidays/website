import type { Doc } from "../../_generated/dataModel";

type Traveller = Pick<Doc<"travellers">, "passportReadByItself" | "updatedAt">;

const isUntouched = ({ passportReadByItself: read, updatedAt }: Traveller) =>
  read !== undefined && read.at === updatedAt;

/**
 * Added from a passport by itself, and nobody on the staff changed anything about them since. No
 * reminder goes out for them yet (owner: nobody gets an email they would not have got before
 * passports were read by themselves). To do shows them, as it shows everybody.
 */
export const isAddedUntouched = (traveller: Traveller) =>
  isUntouched(traveller) && traveller.passportReadByItself?.added === true;

/** The same for a passport's expiry date that the CRM read by itself, also on somebody staff added. */
export const isExpiryUntouched = isUntouched;
