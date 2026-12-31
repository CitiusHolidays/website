import type { NamedTableInfo, OrderedQuery } from "convex/server";
import type { DataModel, Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { ownMarks } from "./lib/driveServer";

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
    more: boolean;
  }> = [];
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
    const rows = await deletionsByHand(ctx, after, after === connected);
    if (rows.length > 0) {
      accounts.push({
        accountEmail: after,
        connected: after === connected,
        files: rows.map(({ driveFileId, kind }) => ({ driveFileId, kind })),
        more: rows.length === SHOWN,
      });
    }
  }
  return accounts;
}
