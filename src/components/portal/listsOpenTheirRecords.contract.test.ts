import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * Finance opened on a list of invoices in which nothing could be pressed. A table whose lines name a
 * record opens that record (`onOpenRow`, or `rowHref` for a record with its own page), or it stands
 * here with the reason why it does not.
 */
const OPENS_NOTHING = {
  "AccountsJobCardView.tsx: No Accounts staff found.": "people to allow, switched in the row",
  "AccountsJobCardView.tsx: No payment terms configured.": "a fixed table of terms",
  "FlightSegmentGroups.tsx: No segments in this group.": "lines of a file, not saved yet",
  "LeaveView.tsx: No leave records yet.":
    "KNOWN FAULT, reported: a request has a record, and only its notice opens it",
  "PassengerImportModal.tsx: emptyLabel": "lines of a sheet, not saved yet",
  "ReportsView.tsx: LOCATION_COLUMNS": "sums by place",
  "ReportsView.tsx: revenueColumns": "sums by kind of query",
  "SettingsView.tsx: No staff records yet.": "staff are changed from the row's own buttons",
  "TeamView.tsx: No active staff records.": "a phone book: the row calls or writes to the person",
};

const ROOT = import.meta.dir;
const TABLE = /^( *)(?:\S.*)?<(?:SelectableDataTable|DataTable)\b/gm;
const OPENS = /\b(?:onOpenRow|rowHref)=/;
const EMPTY_WORDS = /empty=(?:"([^"]+)"|\{(\w+)\})/;
const LAST_WORDS = /"(No [^"]+)"/;
const COLUMNS = /columns=\{(\w+)/;

const tables = readdirSync(ROOT, { recursive: true })
  .map(String)
  .filter(
    (path) =>
      path.endsWith(".tsx") && !path.includes(".test.") && path !== "SelectableDataTable.tsx"
  )
  .flatMap((path) => {
    const code = readFileSync(join(ROOT, path), "utf8");
    return [...code.matchAll(TABLE)].map((match) => {
      const rest = code.slice(match.index);
      const block = rest.slice(0, rest.indexOf(`\n${match[1]}/>`));
      const words = EMPTY_WORDS.exec(block);
      const name = words?.[1] ?? LAST_WORDS.exec(block)?.[1] ?? words?.[2];
      const isSum = path.endsWith("ReportsView.tsx");
      return {
        name: `${path.slice(path.lastIndexOf("/") + 1)}: ${(isSum ? null : name) ?? COLUMNS.exec(block)?.[1]}`,
        opens: OPENS.test(block),
      };
    });
  });

test("Every table opens the records its lines name, or is listed with a reason", () => {
  expect(tables.length).toBeGreaterThan(25);
  const silent = new Set(tables.filter(({ opens }) => !opens).map(({ name }) => name));
  expect([...silent].sort()).toEqual(Object.keys(OPENS_NOTHING).sort());
});
