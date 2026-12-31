import type { WithoutSystemFields } from "convex/server";
import type { Doc, TableNames } from "../convex/_generated/dataModel";
import fixture from "./oldImport.fixture.json";
import type { Harness } from "./passengerImportHarness";

/** How many rows of `oldSheet` the saved rows below came from. */
export const OLD_ROWS = 30;
/** A second import by the same code, of a sheet that it reads in full. */
export const PLAIN_ROWS = 5;
export const PLAIN_HEADINGS = [
  "Surname",
  "Given Name",
  "Contact Number",
  "Passport Number",
] as const;

const TABLES = [
  "travellers",
  "passportDetails",
  "visaRecords",
  "passengerImportOperations",
  "passengerImportOperationBatches",
  "crmImportBatches",
  "activityLogs",
] as const satisfies readonly TableNames[];
const STAFF_ID = "0000000000000000010000staffUsers";

/**
 * Puts on the Job Card what the import of 30 December 2026 (main-1231c, 04f7306) wrote for the first
 * rows of `oldSheet`. That code made these rows itself, in a test database with this harness's own
 * staff member and key; only the ids are new here.
 */
export async function savedByOldImport(f: Harness, which: keyof typeof fixture = "full") {
  const saved = fixture[which];
  await f.t.run(async (ctx) => {
    const staff = await ctx.db.query("staffUsers").first();
    const ids = new Map<string, string>([
      [STAFF_ID, String(staff?._id)],
      [saved.passengerImportOperations[0].jobCardId, f.jobCardId],
    ]);
    const withNewIds = (text: string) =>
      [...ids].reduce((renamed, [before, now]) => renamed.replaceAll(before, now), text);
    const insertRows = async (table: (typeof TABLES)[number]) => {
      await Promise.all(
        saved[table].map(async ({ _id, ...row }) => {
          // SAFETY: the rows are the old import's own; the schema of the test database checks them.
          const document = JSON.parse(withNewIds(JSON.stringify(row))) as WithoutSystemFields<
            Doc<typeof table>
          >;
          ids.set(_id, await ctx.db.insert(table, document));
        })
      );
    };
    // One table after another: a row names the ids of the tables before it.
    await TABLES.reduce<Promise<void>>(
      (earlier, table) => earlier.then(() => insertRows(table)),
      Promise.resolve()
    );
  });
}
