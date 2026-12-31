import type { NamedTableInfo, OrderedQuery } from "convex/server";
import type { DataModel, Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { propertiesWhen } from "../lib/runtimeValues";
import { leaveInDrive, ownMarks, serverKind } from "./lib/driveServer";

const ACCOUNTS_SHOWN = 10;
const SHOWN = 100;

/** Only what this server made: another one's is not the CRM's here, whoever copied the row. */
export const deletionsMadeHere = (
  rows: OrderedQuery<NamedTableInfo<DataModel, "tripPassportDriveDeletions">>
) => rows.filter((q) => q.or(...ownMarks().map((mark) => q.eq(q.field("server"), mark))));

/** One account's deletions a person has to do: all of them once the account is not connected. */
export function deletionsByHand(ctx: QueryCtx, accountEmail: string, connected: boolean) {
  return deletionsMadeHere(
    ctx.db
      .query("tripPassportDriveDeletions")
      .withIndex("by_accountEmail_and_exhausted_and_nextAttemptAt", (q) =>
        connected
          ? q.eq("accountEmail", accountEmail).eq("exhausted", true)
          : q.eq("accountEmail", accountEmail)
      )
  ).take(SHOWN);
}

/**
 * One account's files and folders the CRM is done with that another server made, by their marks. No
 * server deletes them: that one may still run. When live's own address changed, they are live's.
 */
export const deletionsOfOthers = (ctx: QueryCtx, accountEmail: string) =>
  ctx.db
    .query("tripPassportDriveDeletions")
    .withIndex("by_accountEmail_and_exhausted_and_nextAttemptAt", (q) =>
      q.eq("accountEmail", accountEmail)
    )
    .filter((q) => q.not(q.or(...ownMarks().map((mark) => q.eq(q.field("server"), mark)))))
    .take(SHOWN);

const listed = (rows: Doc<"tripPassportDriveDeletions">[]) =>
  rows.map(({ driveFileId, kind }) => ({ driveFileId, kind }));

/** What an Admin deletes in Drive by hand, per account: ids only, to open each one there. */
export async function passportsToDeleteByHand(
  ctx: QueryCtx,
  connection: Doc<"googleDriveConnections"> | null
) {
  const connected = connection?.status === "connected" ? connection.accountEmail : undefined;
  const accounts: Array<{
    accountEmail: string;
    connected: boolean;
    files: Array<{ driveFileId: string; kind: "file" | "folder" }>;
    leaveThem?: string;
    madeBy?: string;
    more: boolean;
  }> = [];
  const leaveThem = leaveInDrive(serverKind());
  let after = "";
  for (let index = 0; index < ACCOUNTS_SHOWN; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each account starts where the last ended in the index.
    const next = await ctx.db
      .query("tripPassportDriveDeletions")
      .withIndex("by_accountEmail_and_exhausted_and_nextAttemptAt", (q) =>
        q.gt("accountEmail", after)
      )
      .first();
    if (!next) {
      break;
    }
    after = next.accountEmail;
    const [rows, ofOthers] = await Promise.all([
      deletionsByHand(ctx, after, after === connected),
      deletionsOfOthers(ctx, after),
    ]);
    const account = { accountEmail: after, connected: after === connected };
    if (rows.length > 0) {
      accounts.push({ ...account, files: listed(rows), more: rows.length === SHOWN });
    }
    for (const madeBy of new Set(ofOthers.map(({ server }) => server))) {
      accounts.push({
        ...account,
        files: listed(ofOthers.filter(({ server }) => server === madeBy)),
        ...propertiesWhen(leaveThem !== null, () => ({ leaveThem: leaveThem ?? undefined })),
        // Without a mark it is from before the marks, and so live's.
        madeBy: madeBy ?? "live",
        more: ofOthers.length === SHOWN,
      });
    }
  }
  return accounts;
}
