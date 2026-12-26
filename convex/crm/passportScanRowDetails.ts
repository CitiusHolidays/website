import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { hashPassportNumber } from "../lib/passportPayloadCrypto";
import { propertiesWhen } from "../lib/runtimeValues";
import { readPassportPayload } from "./passportDetailsWrite";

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
  /** The hash of the number in the row's encrypted details. */
  numberHash: string | undefined;
  row: ScanRow;
  /** Whose passport the row is, as far as the scan and its review can tell. */
  travellerId: Id<"travellers"> | undefined;
  /** Whether that traveller is the one the row was applied to, as it was last read. */
  wasApplied: boolean;
}

/** A retention page or a bulk delete asks about many guests of one Job Card in one transaction. */
const rowsByTransaction = new WeakMap<object, Map<Id<"jobCards">, Promise<JobCardScanRow[]>>>();

async function numberHashOf(ciphertext: string | undefined) {
  const number = ciphertext && (await readPassportPayload(ciphertext))?.number;
  return number ? await hashPassportNumber(number) : undefined;
}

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
        numberHash: await numberHashOf(row.detailsCiphertext),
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
 * Clears the details in every scan row of this guest: the rows applied to or suggested for them,
 * and any other waiting row with the number of the passport that goes. With `guestLeaves` (deleted
 * or anonymised) the rows are also marked, so that no later reading of their files stores details.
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
  const numbers = new Set(
    await Promise.all(
      passports.map(
        // An older stored hash can have been made from the number with its spaces.
        async (passport) =>
          (await numberHashOf(passport.encryptedPayload)) ?? passport.passportNumberHash
      )
    )
  );
  const theirs = rows.filter(
    ({ numberHash, travellerId, wasApplied }) =>
      travellerId === traveller._id ||
      (!wasApplied && numberHash !== undefined && numbers.has(numberHash))
  );
  await Promise.all(
    theirs.map(({ row }) =>
      ctx.db.patch("passportNameScanResults", row._id, {
        ...NO_ROW_DETAILS,
        ...propertiesWhen(guestLeaves, () => ({ keepsNoDetails: true })),
      })
    )
  );
}
