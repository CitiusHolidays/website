import { fromAny } from "@total-typescript/shoehorn";
import type { Value } from "convex/values";
import type { Id, TableNames } from "../_generated/dataModel";
import { hasOwnKey, isRuntimeObject, isRuntimeString } from "../lib/runtimeValues";
import schema from "../schema";
import { type Company, CUSTOMER, identityOf, ORGANIZER, STRANGER } from "./company.fixture";
import { readEverything } from "./ledger.fixture";

type Row = Record<string, Value>;

/** What belongs to nobody's trip, or only tells of it. */
const NOT_COPIED =
  /^(?:staffUsers|authIdentity|office|operational|activityLogs|notification|crmMetric|crmListSearch|queryCommercialProjection|proposalAttachmentSummary|invoiceOutstandingProjection|portalNavigationActivity|e2e)/;
/** Everything of a trip or an order hangs on one of these. */
const ROOTS = new Set<string>(["bookings", "jobCards", "proposals", "queries", "userProfiles"]);
const TABLES = Object.keys(schema.tables).filter(
  (name): name is TableNames => hasOwnKey(schema.tables, name) && !NOT_COPIED.test(name)
);

/** The customer's copies are the other customer's. */
const [ours, others, organizer] = [CUSTOMER, STRANGER, ORGANIZER].map(identityOf);
const OTHER_PERSON = new Map([
  [ours.tokenIdentifier, others.tokenIdentifier],
  [ours.email, others.email],
  [organizer.tokenIdentifier, `${organizer.tokenIdentifier} of another trip`],
]);

/** The same value with every text in it replaced. */
export function mapText(value: Value, change: (text: string) => string): Value {
  if (isRuntimeString(value)) {
    return change(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapText(item, change));
  }
  if (isRuntimeObject(value) && !(value instanceof ArrayBuffer)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name,
        mapText(fromAny<Value, unknown>(item), change),
      ])
    );
  }
  return value;
}

/**
 * Files every record of every trip, order and customer a second time, as if it were somebody
 * else's: all ids inside the copies name copies. So the one thing wrong with a copy is whose it
 * is. Gives back the copy of each record, by its id, and everything there is now.
 */
export async function fileTwins(company: Company) {
  const pairs = await company.t.run(async ({ db }) => {
    const all = (
      await Promise.all(
        TABLES.map(async (table) =>
          fromAny<Row[], unknown>(await db.query(table).collect()).map((row) => ({ row, table }))
        )
      )
    ).flat();
    const theirs = new Map(
      all.filter(({ table }) => ROOTS.has(table)).map(({ row }) => [String(row._id), ""])
    );
    const names = (row: Row) => {
      let named = false;
      mapText(row, (text) => {
        named ||=
          theirs.has(text) || text === ours.tokenIdentifier || text === organizer.tokenIdentifier;
        return text;
      });
      return named;
    };
    // One round can find a row that names a row of the round before.
    let found = all;
    while (found.length > 0) {
      found = all.filter(({ row }) => !theirs.has(String(row._id)) && names(row));
      for (const { row } of found) {
        theirs.set(String(row._id), "");
      }
    }
    const copied = all.filter(({ row }) => theirs.has(String(row._id)));
    for (const { row, table } of copied) {
      const { _creationTime: _time, _id, ...fields } = row;
      // biome-ignore lint/performance/noAwaitInLoops: the ids follow this order
      theirs.set(String(_id), await db.insert(table, fromAny<never, Row>(fields)));
    }
    for (const { row, table } of copied) {
      const { _creationTime: _time, _id, ...fields } = row;
      const own = mapText(fields, (text) => OTHER_PERSON.get(text) ?? theirs.get(text) ?? text);
      // biome-ignore lint/performance/noAwaitInLoops: one row after another
      await db.replace(
        table,
        fromAny<Id<TableNames>, string>(theirs.get(String(_id)) ?? ""),
        fromAny<never, Value>(own)
      );
    }
    return [...theirs];
  });
  return { everything: await readEverything(company), twins: new Map(pairs) };
}
