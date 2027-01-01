import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { PASSENGER_KINDS, type PassengerKind } from "../../../convex/crm/passengerKindPolicy";
import {
  addGuests,
  exportSheet,
  type Harness,
  installExportEnvironment,
  NOW,
  SPECIMEN,
  setup,
} from "../../../test-helpers/passengerExportHarness";
import {
  commitChoosing,
  importSheet,
  importSheetChoosing,
  takeSheet,
} from "../../../test-helpers/passengerImportSheets";
import { PASSENGER_EXPORT_KINDS } from "./passengerExportContract";
import { toPassengerImportInput } from "./passengerImportRows";
import { parseRoomingWorkbook, parseVisaWorkbook } from "./spreadsheetImports";

/** The sheets of a trip beside its steps and automatic rooms. Synthetic people only. */
installExportEnvironment();

const settle = (f: Harness) => f.t.finishAllScheduledFunctions(vi.runAllTimers);

const saved = (f: Harness, travellerId: Id<"travellers">) =>
  f.t.run((ctx) => ctx.db.get("travellers", travellerId));

/** Two men the automatic rooms have put in one room. One of them asked for something. */
async function tripWithRooms() {
  const f = await setup();
  await f.t.run(async (ctx) => {
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "test",
      activatedByName: "Test",
      key: "global",
      reason: "Test",
      revision: 1,
    });
    await ctx.db.insert("operationalControlStates", {
      key: "operations.automatic_rooms",
      reason: "Test",
      revision: 1,
      state: "enabled",
      // Switched on before these guests came. In the same moment they would wait for the button.
      updatedAt: NOW - 1,
      updatedBy: "test",
      updatedByName: "Test",
    });
  });
  const traveller = (specialRequests: string): Partial<Doc<"travellers">> => ({
    gender: "Male",
    hasPassportScan: true,
    isMinor: false,
    passportCheckStatus: "verified",
    passportStatus: "Received",
    specialRequests,
  });
  const ids = await addGuests(f, {
    "NAIR ARJUN": {
      checkStatus: "verified",
      fields: { ...SPECIMEN, number: "L898902C4", sex: "M" },
      scan: true,
      traveller: traveller("Wheelchair"),
    },
    "SHAH RAVI": {
      checkStatus: "verified",
      fields: { ...SPECIMEN, number: "L898902C3", sex: "M" },
      scan: true,
      traveller: traveller(""),
    },
  });
  await f.ops.mutation(api.crm.ops.createHotel, {
    jobCardId: f.jobCardId,
    name: "Synthetic Palace",
  });
  await settle(f);
  expect((await saved(f, ids["NAIR ARJUN"]))?.hotelAllocation).toBe("Room 1");
  return { arjun: ids["NAIR ARJUN"], f, ravi: ids["SHAH RAVI"] };
}

const countsMatch = async (f: Harness) =>
  (await f.t.query(internal.crm.tripCounts.checkTrip, { jobCardId: f.jobCardId })).matches;

/** One guest the CRM has and one it has not, in the headings each sheet uses. */
const SHEETS = {
  passenger: {
    header: ["WILLING TO GO", "Name As per Govt. ID Proof", "Passport no", "Gender"],
    known: ["CONFIRMED", "NAIR ARJUN", "L898902C4", "Male"],
    novel: ["CONFIRMED", "SEN KABIR", "", "Male"],
  },
  passport: {
    header: ["SURNAME", "GIVEN NAME", "Passport Number", "Gender"],
    known: ["NAIR", "ARJUN", "L898902C4", "Male"],
    novel: ["SEN", "KABIR", "", "Male"],
  },
  rooming: {
    header: ["SURNAME", "GIVEN NAME", "Passport Number", "Gender", "ROOMING Category"],
    known: ["NAIR", "ARJUN", "L898902C4", "Male", "TWIN"],
    novel: ["SEN", "KABIR", "", "Male", "SINGLE"],
  },
  traveller: {
    header: ["SURNAME", "GIVEN NAME", "Passport Number", "Gender", "ROOMING Category"],
    known: ["NAIR", "ARJUN", "L898902C4", "Male", "TWIN"],
    novel: ["SEN", "KABIR", "", "Male", "SINGLE"],
  },
  visa: {
    header: ["SURNAME", "GIVEN NAME", "Passport Number", "Gender", "Status Of Visa"],
    known: ["NAIR", "ARJUN", "L898902C4", "Male", "Submitted"],
    novel: ["SEN", "KABIR", "", "Male", "Submitted"],
  },
} satisfies Record<PassengerKind, { header: string[]; known: string[]; novel: string[] }>;

describe("importing a sheet on a trip with rooms", () => {
  test.each(PASSENGER_KINDS)(
    "%s: updates one, adds one, counts both, and takes nobody's room",
    async (kind) => {
      const { arjun, f, ravi } = await tripWithRooms();
      const { header, known, novel } = SHEETS[kind];
      const result = await importSheetChoosing(f, takeSheet, kind, header, known, novel);
      expect(result.previewed).toEqual(["update", "create"]);
      expect(result.saved).toEqual(["updated", "created"]);
      await settle(f);
      expect(await countsMatch(f)).toBe(true);
      const trip = await f.ops.query(api.crm.tripSteps.getTrip, {
        jobCardId: f.jobCardId,
        today: "2026-12-26",
      });
      expect(trip?.[0]?.travellers).toBe(3);
      expect((await saved(f, arjun))?.hotelAllocation).toBe("Room 1");
      expect((await saved(f, arjun))?.specialRequests).toBe("Wheelchair");
      expect((await saved(f, ravi))?.hotelAllocation).toBe("Room 1");
      const visas = trip?.[0]?.steps.find(({ step }) => step === "visas");
      if (kind === "visa") {
        expect(visas?.underWay).toEqual([{ code: "visas_asked", count: 2 }]);
      }
    }
  );
});

describe("exporting from a trip with rooms", () => {
  test.each(PASSENGER_EXPORT_KINDS)("%s: the sheet comes out", async (kind) => {
    const { f } = await tripWithRooms();
    const sheet = await exportSheet(f, kind);
    // Both passports are in order, and the sheet of passports to put right says so.
    expect(sheet.rows.map((row) => row.SURNAME || row["Sl.no."])).toEqual(
      kind === "exceptions" ? ["No guest on this Job Card needs passport work."] : expect.anything()
    );
    expect(sheet.rows).toHaveLength(kind === "exceptions" ? 1 : 2);
  });
});

describe("the rooming sheet there and back", () => {
  /** The sheet as a hotel gets it, and a way to bring back what the hotel made of it. */
  async function printed() {
    const world = await tripWithRooms();
    const sheet = await exportSheet(world.f, "rooming");
    const [name] = sheet.asWorkbook.SheetNames;
    const [headers = [], ...rows] = sheet.asWorkbook.Sheets[name] ?? [];
    const [remarks, room] = [headers.indexOf("REMARKS"), headers.indexOf("ROOM")];
    const back = async (
      cells: string[][],
      { choose = takeSheet, jobCardId = world.f.jobCardId } = {}
    ) => {
      const parsed = parseRoomingWorkbook({
        SheetNames: [name],
        Sheets: { [name]: [headers, ...cells] },
      });
      expect(parsed.errors).toEqual([]);
      const { result } = await commitChoosing(
        { jobCardId, ops: world.f.ops },
        choose,
        parsed.rows.map(toPassengerImportInput)
      );
      await settle(world.f);
      return result;
    };
    const now = async () =>
      (await Promise.all([saved(world.f, world.arjun), saved(world.f, world.ravi)])).map(
        (guest) => [guest?.hotelAllocation, guest?.specialRequests]
      );
    /** The rows, with one guest's remark written over by the hotel. */
    const edited = (surname: string, change: (remark: string) => string) =>
      rows.map((row) =>
        row.includes(surname)
          ? row.map((cell, index) => (index === remarks ? change(cell) : cell))
          : row
      );
    return { ...world, back, edited, now, remarks, room, rows };
  }

  test("tells the hotel the room and the request, and brings neither into the wrong place", async () => {
    const { arjun, back, f, now, remarks, room, rows } = await printed();
    expect(rows.map((row) => [row[room], row[remarks]])).toEqual([
      ["Room 1", "Wheelchair"],
      ["Room 1", ""],
    ]);
    await back(rows);
    expect(await now()).toEqual([
      ["Room 1", "Wheelchair"],
      ["Room 1", ""],
    ]);
    // An old sheet: Arjun was moved after it was printed. His new room stays, with no room as request.
    await f.ops.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId: arjun,
    });
    await back(rows);
    expect((await now())[0]).toEqual(["Room 2", "Wheelchair"]);
    expect(await countsMatch(f)).toBe(true);
  });

  test("in another order, every guest still has their own room and request", async () => {
    const { back, now, rows } = await printed();
    await back([...rows].reverse());
    expect(await now()).toEqual([
      ["Room 1", "Wheelchair"],
      ["Room 1", ""],
    ]);
  });

  test.each([
    ["puts its own room in the remarks", () => "Room 204 | Wheelchair", "Room 204 | Wheelchair"],
    ["writes behind", (cell: string) => `${cell}, late arrival`, "Wheelchair, late arrival"],
  ])("a hotel that %s: all of it stays to be read", async (_what, change, expected) => {
    const { back, edited, now } = await printed();
    // Unless whoever uploads it takes the sheet's words, the saved ones stay.
    await back(edited("NAIR", change), { choose: () => ({}) });
    expect((await now())[0]).toEqual(["Room 1", "Wheelchair"]);
    await back(edited("NAIR", change));
    // What the hotel wrote is text for a person to read. It moves nobody.
    expect(await now()).toEqual([
      ["Room 1", expected],
      ["Room 1", ""],
    ]);
  });

  test("a hotel that changes the room column moves nobody", async () => {
    const { back, now, room, rows } = await printed();
    await back(rows.map((row) => row.map((cell, index) => (index === room ? "204" : cell))));
    expect(await now()).toEqual([
      ["Room 1", "Wheelchair"],
      ["Room 1", ""],
    ]);
  });

  test("on another trip, the request comes along and the room does not", async () => {
    const { back, f, rows } = await printed();
    const other = await f.t.run(async (ctx) => {
      const job = await ctx.db.get("jobCards", f.jobCardId);
      if (!job) {
        throw new Error("The trip is gone");
      }
      const { _creationTime, _id, ...fields } = job;
      return await ctx.db.insert("jobCards", { ...fields, jobCode: "JC-OTHER" });
    });
    const result = await back(rows, { jobCardId: other });
    expect(result.rowResults.map(({ disposition }) => disposition)).toEqual(["created", "created"]);
    const guests = await f.t.run((ctx) =>
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", other))
        .collect()
    );
    expect(guests.map((guest) => [guest.hotelAllocation, guest.specialRequests])).toEqual([
      ["Twin", "Wheelchair"],
      ["Twin", ""],
    ]);
  });

  test("a new guest from a hotel's own sheet keeps the hotel's room as text", async () => {
    const { f } = await tripWithRooms();
    await importSheet(
      f,
      "rooming",
      ["SURNAME", "GIVEN NAME", "Passport Number", "ROOMING Category", "REMARKS"],
      ["SEN", "KABIR", "", "SINGLE", "Room 204"]
    );
    const guests = await f.t.run((ctx) => ctx.db.query("travellers").collect());
    expect(guests.find(({ surname }) => surname === "SEN")?.specialRequests).toBe("Room 204");
  });

  test("a kind of room nobody chose is printed as a guess, and does not come back as a choice", async () => {
    const { arjun, back, edited, f, ravi } = await printed();
    await f.t.run((ctx) => ctx.db.patch("travellers", arjun, { notRecordedFields: ["roomType"] }));
    const kinds = async () =>
      (await exportSheet(f, "rooming")).rows.map((row) => row["ROOMING Category"]);
    expect(await kinds()).toEqual(["TWIN, not confirmed", "TWIN"]);
    const rooms = await f.ops.query(api.crm.rooms.getTripRooms, { jobCardId: f.jobCardId });
    expect(rooms?.groups[0]?.rooms).toMatchObject([
      {
        kind: "Twin",
        kindConfirmed: false,
        people: [{ roomTypeConfirmed: false }, { roomTypeConfirmed: true }],
      },
    ]);
    const sheet = await exportSheet(f, "rooming");
    const [, ...rows] = sheet.asWorkbook.Sheets[sheet.asWorkbook.SheetNames[0]] ?? [];
    await back(rows);
    expect((await saved(f, arjun))?.notRecordedFields).toEqual(["roomType"]);
    expect((await saved(f, ravi))?.roomType).toBe("Twin");
    // The hotel, or staff, write a kind: that is a choice.
    await back(
      edited("NAIR", (cell) => cell).map((row) =>
        row.map((cell) => (cell === "TWIN" && row.includes("NAIR") ? "DOUBLE" : cell))
      ),
      { choose: () => ({}) }
    );
    expect(await saved(f, arjun)).toMatchObject({ roomType: "Double" });
    expect((await saved(f, arjun))?.notRecordedFields).toBeUndefined();
  });
});

test("the visa sheet there and back keeps who needs no visa and who gets one on arrival", async () => {
  const { arjun, f, ravi } = await tripWithRooms();
  const set = (status: "Not Required" | "Submitted" | "Visa on Arrival", id: Id<"travellers">) =>
    f.ops.mutation(api.crm.visa.setMany, { status, travellerIds: [id] });
  await set("Visa on Arrival", arjun);
  await set("Not Required", ravi);
  const sheet = await exportSheet(f, "visa");
  await set("Submitted", arjun);
  await set("Submitted", ravi);
  await commitChoosing(
    f,
    takeSheet,
    parseVisaWorkbook(sheet.asWorkbook).rows.map(toPassengerImportInput)
  );
  await settle(f);
  const guests = [await saved(f, arjun), await saved(f, ravi)];
  expect(guests.map((guest) => [guest?.visaRequired, guest?.visaStatus])).toEqual([
    [true, "Visa on Arrival"],
    [false, "Not Required"],
  ]);
  const trip = await f.ops.query(api.crm.tripSteps.getTrip, {
    jobCardId: f.jobCardId,
    today: "2026-12-26",
  });
  expect(trip?.[0]?.steps.find(({ step }) => step === "visas")).toMatchObject({
    done: 1,
    state: "done",
    total: 1,
  });
});
