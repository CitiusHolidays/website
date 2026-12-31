import type { Doc } from "../../_generated/dataModel";
import { decryptPassportPayloadJson } from "../../lib/passportPayloadCrypto";
import { canBePassportNumber, knownPassportFields } from "./passportFields";

type PassportFile = Pick<Doc<"passportDetails">, "driveFileId" | "storageId">;

/** Whether there is a picture to compare the details with. */
export const hasPassportPicture = ({ driveFileId, storageId }: PassportFile) =>
  Boolean(storageId || driveFileId);

/**
 * Whether a passport is on record: a picture, the scan the details were read from, or a text that can
 * be its number. A birth date or "N/A" alone is not one. Without a picture the details are opened to
 * see; those that cannot be opened count as a passport, so that somebody looks at them.
 */
export async function holdsPassport(
  details: Pick<Doc<"passportDetails">, "driveFileId" | "encryptedPayload" | "storageId">
) {
  if (hasPassportPicture(details)) {
    return true;
  }
  const fields = await decryptPassportPayloadJson(details.encryptedPayload);
  return !fields || canBePassportNumber(knownPassportFields(fields).number ?? "");
}

/** What a traveller row says of their saved details: whether they are a passport, and have a picture. */
export async function passportCopies(details: Parameters<typeof holdsPassport>[0]) {
  const isThere = await holdsPassport(details);
  return {
    isThere,
    marks: {
      passportDetailsOnly: isThere ? undefined : true,
      passportPictureMissing: isThere && !hasPassportPicture(details) ? true : undefined,
    },
  };
}
