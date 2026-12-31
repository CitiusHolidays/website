import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { InternalPassengerImportRow } from "./importRows";

/**
 * An upload may come long after its check, and others work on the Job Card meanwhile. The check
 * gives the window a fingerprint of all it showed of each guest that the row can write
 * (`shownOf` in importSavedValues.ts), and the upload brings them back. A value that is another one
 * now stays as it is, and the report says so. A row is refused when the guest is no longer who the
 * person uploading was shown. What the upload itself wrote is no such change: the guest remembers
 * the check behind the last upload. A window from before December 2026 sends nothing, and its
 * upload is compared with nothing.
 */

/** Thrown before the first write of a row; its words name people, so nothing stores them. */
export class ChangedSinceCheck extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChangedSinceCheck";
  }
}

/** What the receipt keeps of such a row. */
export const CHANGED_SINCE_CHECK_MESSAGE =
  "This guest changed on the Job Card after the check, so the row was not saved. Import the sheet again to see the guest as saved now.";

const AFTER_CHECK = "after you checked this sheet, so the row was not saved.";
const CHECK_AGAIN = "Import the sheet again to see what is saved now.";

const passportWords = ({ passportLastFour }: InternalPassengerImportRow) =>
  passportLastFour ? `Passport ****${passportLastFour}` : "This passport number";

/** The guest who was shown is not on the Job Card any more, or no longer fits the row. */
export async function goneMessage(
  ctx: QueryCtx,
  row: InternalPassengerImportRow,
  shownId: Id<"travellers">,
  jobCardId: Id<"jobCards">
) {
  const shown = await ctx.db.get("travellers", shownId);
  const name = row.fullName.trim();
  if (!shown) {
    return `${name} was deleted from this Job Card ${AFTER_CHECK} Import the sheet again to decide whether to add them.`;
  }
  return String(shown.jobCardId) === String(jobCardId)
    ? `The guest shown for ${name} was changed on this Job Card ${AFTER_CHECK} ${CHECK_AGAIN}`
    : `${name} was moved to another Job Card ${AFTER_CHECK} Open that Job Card to change them there.`;
}

/** Another person has the row's number, or its name, than the one who was shown. */
export const otherPersonMessage = (
  row: InternalPassengerImportRow,
  guest: Doc<"travellers">,
  hasNumber: boolean
) =>
  hasNumber
    ? `${passportWords(row)} was saved for ${guest.fullName} ${AFTER_CHECK} Find out whose passport it is, correct the sheet or that guest, then import again.`
    : `The guest of this row was renamed to ${guest.fullName} ${AFTER_CHECK} Find out which name is right, correct the sheet or that guest, then import again.`;

export const addedMessage = (guest: Doc<"travellers">) =>
  `${guest.fullName} was added to this Job Card with other details ${AFTER_CHECK} ${CHECK_AGAIN}`;

export const passportChangedMessage = (guest: Doc<"travellers">) =>
  `The passport details of ${guest.fullName} were changed on the Job Card ${AFTER_CHECK} ${CHECK_AGAIN}`;
