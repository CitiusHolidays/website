import { describe, expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import {
  addGuests,
  exportSheet,
  type Guest,
  installExportEnvironment,
  SPECIMEN,
  setup,
} from "../../../test-helpers/passengerExportHarness";
import { PASSENGER_EXPORT_KINDS, type PassengerExportKind } from "./passengerExportContract";
import { passengerImportCommitRequests } from "./passengerImportClient";
import { toPassengerImportInput } from "./passengerImportRows";
import { parseTravellerMasterWorkbook } from "./spreadsheetImports";

installExportEnvironment();

const PEOPLE = 39;
const guestName = (index: number) => `GUEST${String(index).padStart(2, "0")} SYNTHETIC`;
const DROPPED = guestName(7);

/** 39 people on the exceptions sheet too: nobody's passport is checked. */
function group(more: (index: number) => Guest["traveller"] = () => ({})) {
  return Object.fromEntries(
    Array.from({ length: PEOPLE }, (_, index): [string, Guest] => [
      guestName(index),
      {
        fields: { ...SPECIMEN, number: `L8989${String(index).padStart(3, "0")}` },
        traveller: more(index),
      },
    ])
  );
}

describe("somebody who is not travelling", () => {
  test.each(PASSENGER_EXPORT_KINDS)(
    "%s: left out, or marked in our own list, and back once they travel again",
    async (kind: PassengerExportKind) => {
      const f = await setup();
      const ids = await addGuests(f, group());
      const travelling = (yes: boolean) =>
        f.ops.mutation(api.crm.rooms.setTravelling, {
          travellerId: ids[DROPPED],
          travelling: yes,
        });
      const numbers = () =>
        f.ops.action(api.crm.importActions.countPassengerExportPassports, {
          exportKind: kind,
          jobCardId: f.jobCardId,
        });
      await travelling(false);

      const { operation, rows } = await exportSheet(f, kind);
      const dropped = rows.filter((row) => row.SURNAME === "GUEST07");
      const listed = kind === "traveller" ? PEOPLE : PEOPLE - 1;
      expect(rows).toHaveLength(listed);
      expect(operation?.rowsProcessed).toBe(listed);
      expect(await numbers()).toMatchObject({ notTravelling: 1, total: listed });
      expect(dropped.map((row) => row.Travelling)).toEqual(
        kind === "traveller" ? ["Not travelling"] : []
      );
      expect(rows.filter((row) => row.Travelling)).toHaveLength(dropped.length);

      await travelling(true);
      const again = await exportSheet(f, kind);
      expect(again.rows).toHaveLength(PEOPLE);
      expect(again.rows.filter((row) => row.Travelling)).toEqual([]);
      expect(await numbers()).toMatchObject({ notTravelling: 0, total: PEOPLE });
    }
  );

  test("a last-minute drop counts the same", async () => {
    const f = await setup();
    await addGuests(f, { "DROP DANA": { traveller: { lastMinuteDrop: true } }, "GOES GITA": {} });
    const { rows } = await exportSheet(f, "rooming");
    expect(rows.map((row) => row.SURNAME)).toEqual(["GOES"]);
  });

  test("bringing the traveller list back makes nobody travel, saved or new", async () => {
    const f = await setup();
    const ids = await addGuests(f, {
      "DROP DANA": { traveller: { cancellation: true } },
      "GOES GITA": {},
    });
    const sheet = await exportSheet(f, "traveller");
    const back = async () => {
      const parsed = parseTravellerMasterWorkbook(sheet.asWorkbook);
      expect(parsed.errors).toEqual([]);
      // Every press of the button is an upload of its own, as in the browser.
      const [request, other] = await passengerImportCommitRequests(
        f.jobCardId,
        parsed.rows.map(toPassengerImportInput),
        crypto.randomUUID()
      );
      expect([request !== undefined, other]).toEqual([true, undefined]);
      await f.ops.action(api.crm.importActions.commitPassengerImport, request);
      const saved = await f.t.run((ctx) => ctx.db.query("travellers").collect());
      return Object.fromEntries(saved.map((row) => [row.surname, row.cancellation ?? false]));
    };
    expect(await back()).toEqual({ DROP: true, GOES: false });
    // Dana was deleted since: the old list brings her back as she was, not travelling.
    await f.ops.mutation(api.crm.travellers.remove, { travellerId: ids["DROP DANA"] });
    expect(await back()).toEqual({ DROP: true, GOES: false });
    // And a list from before she decided to go after all does not take her off the trip.
    const saved = await f.t.run((ctx) => ctx.db.query("travellers").collect());
    const dana = saved.find((row) => row.surname === "DROP");
    await f.ops.mutation(api.crm.rooms.setTravelling, {
      travellerId: dana?._id ?? "",
      travelling: true,
    });
    expect(await back()).toEqual({ DROP: false, GOES: false });
  });
});

describe("the rooming list", () => {
  test("goes room by room, with names people can read, and who has no room at the end", async () => {
    const f = await setup();
    // More people than one page of the export, so rooms are put in order across pages too.
    const people = Object.fromEntries(
      Array.from({ length: 130 }, (_, index): [string, Guest] => {
        // The last to be added have the first rooms; six have none, three of them only a kind.
        const room = `Room ${Math.floor((129 - index) / 2) + 1}`;
        const hotelAllocation = index < 6 ? (["", "Twin"][index % 2] ?? "") : room;
        return [
          `P${String(index).padStart(3, "0")} SYNTHETIC`,
          { traveller: { hotelAllocation, specialRequests: index === 129 ? "Wheelchair" : "" } },
        ];
      })
    );
    await addGuests(f, people);
    const { rows } = await exportSheet(f, "rooming");
    const rooms = rows.map((row) => row.ROOM);
    const placed = rooms.filter(Boolean);
    expect(placed).toHaveLength(124);
    expect(placed).toEqual(
      Array.from({ length: 124 }, (_, index) => `Room ${Math.floor(index / 2) + 1}`)
    );
    expect(rooms.slice(124)).toEqual(["", "", "", "", "", ""]);
    // P129 and P128 share Room 1, in the order they were added.
    expect(rows.slice(0, 2).map((row) => [row.SURNAME, row.REMARKS])).toEqual([
      ["P128", ""],
      ["P129", "Wheelchair"],
    ]);
    expect(rows.flatMap((row) => Object.values(row)).join("")).not.toContain("[");
  });
});
