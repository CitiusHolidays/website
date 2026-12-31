import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import { currentNumberHash } from "./earlierImportValues";
import { payloadNumberHash, readPassportPayload } from "./passportDetailsWrite";

/**
 * What a Passport Name Scan's rows still hold of a guest's passport (ADR 0022). A row keeps the
 * encrypted details only while it waits for review. When a passport or a guest goes before that,
 * the details in the rows that belong to them go in the same transaction.
 */

/** A row's encrypted details and the facts about reading them, cleared together. */
export const NO_ROW_DETAILS = {
  detailsCiphertext: undefined,
  detailsRead: undefined,
  detailsWarnings: undefined,
};

type ScanRow = Doc<"passportNameScanResults">;

interface JobCardScanRow {
  /** The hash of the number in the row's encrypted details; none when nobody can tell it. */
  numberHash: string | undefined;
  row: ScanRow;
  /** Whose passport the row is, as far as the scan and its review can tell. */
  travellerId: Id<"travellers"> | undefined;
  /** Whether that traveller is the one the row was applied to, as it was last read. */
  wasApplied: boolean;
}

/** A retention page or a bulk delete asks about many guests of one Job Card in one transaction. */
const rowsByTransaction = new WeakMap<object, Map<Id<"jobCards">, Promise<JobCardScanRow[]>>>();

async function loadScanRows(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const [rows, applications] = await Promise.all([
    ctx.db
      .query("passportNameScanResults")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    ctx.db
      .query("passportNameScanApplications")
      .withIndex("by_jobCardId_and_travellerId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
  ]);
  const lastApplied = new Map(
    applications
      .sort((left, right) => left.appliedAt - right.appliedAt)
      .map((application) => [application.resultId, application])
  );
  return await Promise.all(
    rows.map(async (row): Promise<JobCardScanRow> => {
      const last = lastApplied.get(row._id);
      const wasApplied = last?.reviewRevision === row.reviewRevision;
      return {
        numberHash: row.detailsCiphertext && (await payloadNumberHash(row.detailsCiphertext)),
        row,
        // A file read again is whoever it suggests now; until then, whoever it was applied to.
        travellerId: wasApplied
          ? last?.travellerId
          : (row.suggestedTravellerId ?? last?.travellerId),
        wasApplied,
      };
    })
  );
}

function scanRowsOf(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const byJobCard =
    rowsByTransaction.get(ctx) ?? new Map<Id<"jobCards">, Promise<JobCardScanRow[]>>();
  rowsByTransaction.set(ctx, byJobCard);
  const rows = byJobCard.get(jobCardId) ?? loadScanRows(ctx, jobCardId);
  byJobCard.set(jobCardId, rows);
  return rows;
}

/**
 * Clears the encrypted details of a passport that goes from the Job Card's scan rows: every row
 * applied to this guest, and every waiting row with the same number. A row only suggested for them
 * may be another passport, so it stays when both numbers are known and differ. With `guestLeaves`
 * (deleted or anonymised) every row of theirs goes, and is marked, so that no later reading of the
 * same version of its file stores details.
 */
export async function forgetScannedDetails(
  ctx: MutationCtx,
  input: {
    guestLeaves: boolean;
    passports: Pick<Doc<"passportDetails">, "encryptedPayload" | "passportNumberHash">[];
    traveller: Pick<Doc<"travellers">, "_id" | "jobCardId">;
  }
) {
  const { guestLeaves, passports, traveller } = input;
  const rows = await scanRowsOf(ctx, traveller.jobCardId);
  if (rows.length === 0) {
    return;
  }
  const [payloads, opened, stored] = await Promise.all([
    Promise.all(passports.map(({ encryptedPayload }) => readPassportPayload(encryptedPayload))),
    Promise.all(passports.map(({ encryptedPayload }) => payloadNumberHash(encryptedPayload))),
    // An older stored hash can have been made from the number with its spaces, so it only adds.
    Promise.all(passports.map(({ passportNumberHash }) => currentNumberHash(passportNumberHash))),
  ]);
  const numbers = new Set([...opened, ...stored]);
  // "TBA" is read, and is not the number of the row: the row is kept, as for any other number.
  const allNumbersKnown = payloads.every((payload) => payload?.number);
  const theirs = rows.filter(({ numberHash, travellerId, wasApplied }) => {
    const hasTheNumber = !wasApplied && numberHash !== undefined && numbers.has(numberHash);
    if (hasTheNumber || travellerId !== traveller._id) {
      return hasTheNumber;
    }
    return guestLeaves || wasApplied || !(allNumbersKnown && numberHash);
  });
  await Promise.all(
    theirs.map(({ row }) =>
      ctx.db.patch("passportNameScanResults", row._id, {
        ...NO_ROW_DETAILS,
        ...propertiesWhen(guestLeaves, () => ({ keepsNoDetails: true })),
      })
    )
  );
}
