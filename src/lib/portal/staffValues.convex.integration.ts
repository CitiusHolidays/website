import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { switchAutomaticRooms } from "../../../convex/crm/operations.fixture";
import type { PassengerKind } from "../../../convex/crm/passengerKindPolicy";
import {
  type Harness,
  installImportEncryptionKey,
  setup,
  sheetRow,
} from "../../../test-helpers/passengerImportHarness";

/**
 * What staff set through an action of the CRM is theirs, also when it is the very value an upload wrote:
 * neither the same sheet again nor an edited one takes it over. What nobody touched follows the sheet.
 */
installImportEncryptionKey();
beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse("2026-12-31T06:00:00Z"),
    toFake: ["Date", "setTimeout", "clearTimeout"],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

type Fields = Partial<
  Pick<
    Doc<"travellers">,
    "foodPreference" | "guestType" | "hotelAllocation" | "paymentType" | "roomType" | "travelHub"
  >
> & {
  travelBatchReference?: string;
  visaNotes?: string;
  visaRequired?: boolean;
  visaStatus?: Doc<"travellers">["visaStatus"];
};
/** The sheet that brings such a value: a rooming list says nothing of food, say. */
function kindOf(fields: Fields): PassengerKind {
  if ("visaStatus" in fields || "visaNotes" in fields) {
    return "visa";
  }
  return "foodPreference" in fields ? "traveller" : "rooming";
}
const NAMES = ["ONE", "TWO", "TRE"];

async function world() {
  const f = await setup();
  const upload = async (fields: Fields) => {
    await f.ops.action(api.crm.importActions.commitPassengerImport, {
      jobCardId: f.jobCardId,
      rows: NAMES.map((name, index) => ({
        ...sheetRow("GUEST", name),
        importKind: kindOf(fields),
        sourceRowNumber: index + 2,
        ...fields,
      })),
    });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  const people = async () => {
    const all = await f.t.run((ctx) => ctx.db.query("travellers").collect());
    return NAMES.map(
      (name) => all.find(({ fullName }) => fullName.includes(name)) ?? expect.fail(`No ${name}`)
    );
  };
  return { f, people, upload };
}
type World = Awaited<ReturnType<typeof world>>;

const visaIdOf = (f: Harness, travellerId: Id<"travellers">) =>
  f.t.run(async (ctx) => {
    const visa = await ctx.db
      .query("visaRecords")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique();
    return String(visa?._id);
  });

interface Case {
  /** Staff act on the first person, or on the first two, and end where the upload was. */
  act: (at: World, first: Doc<"travellers">, second: Doc<"travellers">) => Promise<void>;
  edited: Fields;
  /** How many of the three it is about: the others follow the edited sheet. */
  people?: 2;
  read: keyof Doc<"travellers">;
  uploaded: Fields;
}

const CASES = {
  "confirmRoom, the room nobody changed": {
    act: async ({ f }, first, second) => {
      await intoOneRoom(f, first, second);
      await f.ops.mutation(api.crm.rooms.confirmRoom, {
        jobCardId: f.jobCardId,
        room: "Suite 9",
        seenPeople: [first._id, second._id],
      });
    },
    edited: { roomType: "Single" },
    people: 2,
    read: "roomType",
    uploaded: { roomType: "Twin" },
  },
  "moveToRoom, two people in one room": {
    act: async ({ f }, first, second) => {
      await intoOneRoom(f, first, second);
    },
    edited: { roomType: "Single" },
    people: 2,
    read: "roomType",
    uploaded: { roomType: "Twin" },
  },
  "setRoomKind, another kind and back": {
    act: async ({ f }, first, second) => {
      await intoOneRoom(f, first, second);
      for (const kind of ["Double", "Twin"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
        await f.ops.mutation(api.crm.rooms.setRoomKind, {
          jobCardId: f.jobCardId,
          kind,
          room: "Suite 9",
          seenPeople: [first._id, second._id],
        });
      }
    },
    edited: { roomType: "Single" },
    people: 2,
    read: "roomType",
    uploaded: { roomType: "Twin" },
  },
  "travellers.update, another kind of room and back": {
    act: async ({ f }, { _id: travellerId }) => {
      await thereAndBack(f, travellerId);
    },
    edited: { roomType: "Single" },
    read: "roomType",
    uploaded: { roomType: "Twin" },
  },
  "updateMany, the food they have already": {
    act: async ({ f }, { _id }) => {
      await f.ops.mutation(api.crm.travellers.updateMany, {
        foodPreference: "Jain",
        travellerIds: [_id],
      });
    },
    edited: { foodPreference: "Veg" },
    read: "foodPreference",
    uploaded: { foodPreference: "Jain" },
  },
  "updateMany, the group they are in already": {
    act: async ({ f }, { _id, travelBatchId }) => {
      await f.ops.mutation(api.crm.travellers.updateMany, { travelBatchId, travellerIds: [_id] });
    },
    edited: { travelBatchReference: "JC / B02" },
    read: "travelBatchReference",
    uploaded: { travelBatchReference: "JC / B01" },
  },
  "updateMany, the hub they have already": {
    act: async ({ f }, { _id }) => {
      await f.ops.mutation(api.crm.travellers.updateMany, {
        travelHub: "DEL",
        travellerIds: [_id],
      });
    },
    edited: { travelHub: "BOM" },
    read: "travelHub",
    uploaded: { travelHub: "DEL" },
  },
  "visa.setMany, the status they have already": {
    act: async ({ f }, { _id }) => {
      await f.ops.mutation(api.crm.visa.setMany, { status: "Submitted", travellerIds: [_id] });
    },
    edited: { visaRequired: true, visaStatus: "Rejected" },
    read: "visaStatus",
    uploaded: { visaRequired: true, visaStatus: "Submitted" },
  },
  "visa.updateRecord, another status and back": {
    act: async ({ f }, { _id }) => {
      const visaRecordId = await visaIdOf(f, _id);
      for (const status of ["Awaiting", "Submitted"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
        await f.ops.mutation(api.crm.visa.updateRecord, { status, visaRecordId });
      }
    },
    edited: { visaRequired: true, visaStatus: "Rejected" },
    read: "visaStatus",
    uploaded: { visaRequired: true, visaStatus: "Submitted" },
  },
  "visa.updateStatus, the status they have already": {
    act: async ({ f }, { _id }) => {
      await f.ops.mutation(api.crm.visa.updateStatus, {
        status: "Submitted",
        visaRecordId: await visaIdOf(f, _id),
      });
    },
    edited: { visaRequired: true, visaStatus: "Rejected" },
    read: "visaStatus",
    uploaded: { visaRequired: true, visaStatus: "Submitted" },
  },
} satisfies Record<string, Case>;

async function intoOneRoom(f: Harness, first: Doc<"travellers">, second: Doc<"travellers">) {
  for (const [travellerId, seenPeople] of [
    [first._id, []],
    [second._id, [first._id]],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
    await f.ops.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "room", room: "Suite 9", seenPeople: [...seenPeople] },
      travellerId,
    });
  }
}

async function thereAndBack(f: Harness, travellerId: Id<"travellers">) {
  for (const roomType of ["Double", "Twin"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
    await f.ops.mutation(api.crm.travellers.update, { roomType, travellerId });
  }
}

const addGroups = (f: Harness) =>
  f.t.run(async (ctx) => {
    for (const batchCode of ["B01", "B02"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
      await ctx.db.insert("travelBatches", {
        batchCode,
        batchReference: `JC / ${batchCode}`,
        confirmedPax: 1,
        createdAt: Date.now(),
        createdBy: "test",
        jobCardId: f.jobCardId,
        status: "Open",
        updatedAt: Date.now(),
      });
    }
    await ctx.db.patch("jobCards", f.jobCardId, { travelBatchCount: 2 });
  });

describe("An action of staff on a value the sheet has too", () => {
  test.each(Object.entries<Case>(CASES))(
    "%s",
    async (_name, { act, edited, people: many, read, uploaded }) => {
      const at = await world();
      await addGroups(at.f);
      await at.upload(uploaded);
      const before = await at.people();
      const [first, second] = before;
      await act(at, first, second);
      // The very same sheet once more says what staff said, and does not make it its own.
      await at.upload(uploaded);
      await at.upload(edited);
      const after = (await at.people()).map((person) => person[read]);
      const kept = before[0][read];
      const sheets = Object.values(edited).at(-1);
      expect(after).toEqual([kept, many ? kept : sheets, sheets]);
    }
  );

  test("the visa notes staff wrote stay, and untouched ones follow", async () => {
    const at = await world();
    await at.upload({ visaNotes: "Sent" });
    const [first] = await at.people();
    const visaRecordId = await visaIdOf(at.f, first._id);
    for (const notes of ["Asked again", "Sent"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
      await at.f.ops.mutation(api.crm.visa.updateRecord, { notes, visaRecordId });
    }
    await at.upload({ visaNotes: "Returned" });
    const notes = await at.f.t.run(async (ctx) =>
      (await ctx.db.query("visaRecords").collect()).map((visa) => visa.notes)
    );
    expect(notes.sort()).toEqual(["Returned", "Returned", "Sent"]);
  });

  test("confirmRoomTypes: a stand-in staff confirmed is theirs, one they left is filled", async () => {
    const at = await world();
    await at.upload({});
    const everybody = await at.people();
    await at.f.t.run(async (ctx) => {
      for (const { _id } of everybody) {
        // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
        await ctx.db.patch("travellers", _id, {
          importedValues: undefined,
          notRecordedFields: ["roomType"],
        });
      }
    });
    await at.f.ops.mutation(api.crm.rooms.confirmRoomTypes, {
      jobCardId: at.f.jobCardId,
      people: everybody.map(({ _id, roomType }) => ({ id: _id, roomType })),
    });
    await at.upload({ roomType: "Twin" });
    await at.upload({ roomType: "Single" });
    expect((await at.people()).map(({ roomType }) => roomType)).toEqual(["Twin", "Twin", "Twin"]);
  });

  test("somebody not travelling, and travelling again, is so whatever a sheet says", async () => {
    const at = await world();
    await at.upload({ roomType: "Twin" });
    const [first, second] = await at.people();
    for (const { _id: travellerId } of [first, second]) {
      // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
      await at.f.ops.mutation(api.crm.rooms.setTravelling, { travellerId, travelling: false });
    }
    await at.f.ops.mutation(api.crm.rooms.setTravelling, {
      travellerId: second._id,
      travelling: true,
    });
    await at.upload({ roomType: "Single" });
    expect((await at.people()).map(({ cancellation }) => Boolean(cancellation))).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("A guest typed in by hand", () => {
  const TYPED = {
    foodPreference: "Jain" as const,
    fullName: "GUEST ONE",
    givenName: "ONE",
    guestType: "Client" as const,
    paymentType: "Company Paid" as const,
    roomType: "Twin" as const,
    surname: "GUEST",
    visaRequired: false,
  };
  const typedIn = async (notAsked?: "roomType"[]) => {
    const at = await world();
    const { jobCardId, ops } = at.f;
    await ops.mutation(api.crm.travellers.create, { ...TYPED, jobCardId, notAsked });
    return at;
  };
  const same = { foodPreference: "Jain", roomType: "Twin" } as const;
  const edited = { foodPreference: "Veg", roomType: "Single", travelHub: "DEL" } as const;

  test("keeps what was typed after the same sheet and an edited one, which fills what is empty", async () => {
    const at = await typedIn();
    await at.upload(same);
    await at.upload(edited);
    const [first, second] = await at.people();
    expect([first.foodPreference, first.roomType, first.travelHub]).toEqual([
      "Jain",
      "Twin",
      "DEL",
    ]);
    // The others came with the sheet, so they follow it.
    expect([second.foodPreference, second.roomType]).toEqual(["Veg", "Single"]);

    // What the sheet filled in is the sheet's.
    await at.upload({ ...edited, travelHub: "BOM" });
    expect((await at.people())[0].travelHub).toBe("BOM");
  });

  test("shows the difference, and the person uploading can take the sheet's", async () => {
    const at = await typedIn();
    await at.upload(same);
    const row = { ...sheetRow("GUEST", "ONE"), ...edited, importKind: "traveller" as const };
    const args = { jobCardId: at.f.jobCardId, rows: [row] };
    const preview = await at.f.ops.action(api.crm.importActions.previewPassengerImport, args);
    const differences = preview.rows[0].differences ?? [];
    expect(differences.map(({ field, saved, sheet }) => [field, saved, sheet])).toEqual([
      ["foodPreference", "Jain", "Veg"],
      ["roomType", "Twin", "Single"],
    ]);
    await at.f.ops.action(api.crm.importActions.commitPassengerImport, {
      ...args,
      choices: { [row.id]: { takeSheet: { foodPreference: differences[0].seen } } },
    });
    const [first] = await at.people();
    expect([first.foodPreference, first.roomType]).toEqual(["Veg", "Twin"]);
  });

  test("a value the form did not ask for is nobody's: once a sheet said it, it follows the sheet", async () => {
    const at = await typedIn(["roomType"]);
    await at.upload(same);
    await at.upload(edited);
    const [first] = await at.people();
    expect([first.foodPreference, first.roomType]).toEqual(["Jain", "Single"]);
  });
});

describe("A guest made from a passport, whose kind of room nobody recorded", () => {
  const STAND_INS = [
    "foodPreference",
    "guestType",
    "paymentType",
    "roomType",
    "visaRequired",
  ] as const;
  async function fromPassports() {
    const at = await world();
    await at.upload({ roomType: "Twin" });
    const everybody = await at.people();
    await at.f.t.run(async (ctx) => {
      await Promise.all(
        everybody.map(({ _id }) =>
          ctx.db.patch("travellers", _id, {
            importedValues: undefined,
            notRecordedFields: [...STAND_INS],
            visaRequired: true,
            visaStatus: "Not Started",
          })
        )
      );
    });
    return at;
  }
  const standIns = async (at: World) =>
    (await at.people()).map(({ notRecordedFields }) => [...(notRecordedFields ?? [])].sort());
  const [food, guest, payment, , visa] = STAND_INS;

  test("moveToRoom and confirmRoom: the kind is theirs; other stand-ins stay for the sheet", async () => {
    const at = await fromPassports();
    const [first, second] = await at.people();
    await intoOneRoom(at.f, first, second);
    expect(await standIns(at)).toEqual([
      [food, guest, payment, visa],
      [food, guest, payment, visa],
      [...STAND_INS],
    ]);
    await at.upload({ roomType: "Single" });
    expect((await at.people()).map(({ roomType }) => roomType)).toEqual(["Twin", "Twin", "Single"]);
  });

  test("an undone move leaves the kind a stand-in, as it was", async () => {
    const at = await fromPassports();
    const [{ _id: travellerId }] = await at.people();
    const { before, press, room } = await at.f.ops.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId,
    });
    await at.f.ops.mutation(api.crm.rooms.undoMove, {
      before,
      press,
      seenRoom: room ?? "",
      travellerId,
    });
    expect((await standIns(at))[0]).toEqual([...STAND_INS]);
    await at.upload({ roomType: "Single" });
    expect((await at.people())[0].roomType).toBe("Single");
  });

  test.each([
    ["foodPreference", "Veg"],
    ["guestType", "Client"],
    ["paymentType", "Company Paid"],
    ["roomType", "Twin"],
  ])("updateMany with %s, the stand-in's own word, records it", async (field, value) => {
    const at = await fromPassports();
    const [{ _id }] = await at.people();
    await at.f.ops.mutation(api.crm.travellers.updateMany, {
      [field]: value,
      travellerIds: [_id],
    });
    expect((await standIns(at))[0]).toEqual(STAND_INS.filter((name) => name !== field));
    expect((await at.people())[0].importedValues).toEqual({ [field]: "staff" });
  });

  test.each([
    ["Submitted", true],
    ["Not Required", false],
  ] as const)("a visa step %s also answers whether a visa is needed", async (status, needed) => {
    const at = await fromPassports();
    const [{ _id }] = await at.people();
    await at.f.ops.mutation(api.crm.visa.updateStatus, {
      status,
      visaRecordId: await visaIdOf(at.f, _id),
    });
    const [first] = await at.people();
    expect([first.visaRequired, first.visaStatus]).toEqual([needed, status]);
    expect((await standIns(at))[0]).not.toContain("visaRequired");
    await at.upload({ visaRequired: !needed });
    const [after] = await at.people();
    expect([after.visaRequired, after.visaStatus]).toEqual([needed, status]);
  });
});

describe("What is not staff's", () => {
  test("a room the CRM gave by itself, and its undo, leave the kind of room to the sheet", async () => {
    const at = await world();
    await switchAutomaticRooms(at.f.t, "enabled");
    const { jobCardId, ops } = at.f;
    await ops.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await at.upload({ roomType: "Twin" });
    const everybody = await at.people();
    await at.f.t.run(async (ctx) => {
      for (const { _id } of everybody) {
        // biome-ignore lint/performance/noAwaitInLoops: one after another, as staff do.
        await ctx.db.patch("travellers", _id, { gender: "Male", isMinor: false });
      }
    });
    await ops.mutation(api.crm.rooms.fillNow, { jobCardId });
    await at.f.t.finishAllScheduledFunctions(vi.runAllTimers);
    const found = await ops.query(api.crm.rooms.getTripRooms, { jobCardId });
    expect(found?.groups[0]?.rooms).toHaveLength(1);
    await at.upload({ roomType: "Triple" });
    expect((await at.people()).map(({ roomType }) => roomType)).toEqual([
      "Triple",
      "Triple",
      "Triple",
    ]);
  });

  test("another field of the same person still follows, and the person uploading can take the sheet's", async () => {
    const at = await world();
    await at.upload({ foodPreference: "Jain", roomType: "Twin" });
    const [first] = await at.people();
    await thereAndBack(at.f, first._id);
    await at.upload({ foodPreference: "Veg", roomType: "Single" });
    const [now] = await at.people();
    expect([now.foodPreference, now.roomType]).toEqual(["Veg", "Twin"]);

    const row = {
      ...sheetRow("GUEST", "ONE"),
      importKind: "rooming" as const,
      roomType: "Single" as const,
    };
    const args = { jobCardId: at.f.jobCardId, rows: [row] };
    const preview = await at.f.ops.action(api.crm.importActions.previewPassengerImport, args);
    const [difference] = preview.rows[0].differences ?? [];
    expect(difference).toMatchObject({ field: "roomType", saved: "Twin", sheet: "Single" });
    await at.f.ops.action(api.crm.importActions.commitPassengerImport, {
      ...args,
      choices: { [row.id]: { takeSheet: { roomType: difference.seen } } },
    });
    expect((await at.people())[0].roomType).toBe("Single");
    // Taken from the sheet, it follows the sheet again.
    await at.upload({ roomType: "Double" });
    expect((await at.people())[0].roomType).toBe("Double");
  });
});
