import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  endHarness,
  passportPage,
  person,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

/** What the second independent review of trips, rooms and passports found. Made-up people only. */
afterEach(endHarness);

const as = (h: TripHarness) => h.as("operations");
const passportOf = async (h: TripHarness, travellerId: Id<"travellers">) =>
  (await h.all("passportDetails")).find((row) => row.travellerId === travellerId);
const picture = (h: TripHarness, storageId: Id<"_storage"> | undefined) =>
  h.t.run(async (ctx) => Boolean(storageId && (await ctx.storage.get(storageId))));

/** Staff upload a picture of their own to one traveller. */
const upload = (h: TripHarness, travellerId: string, page: string) =>
  as(h).fetch("/portal/traveller-passport", {
    body: passportBytes(page),
    headers: { "X-Traveller-Id": travellerId },
    method: "POST",
  });

async function rooms(h: TripHarness, trip: Id<"jobCards">) {
  const found = await as(h).query(api.crm.rooms.getTripRooms, { jobCardId: trip });
  return (found?.groups ?? []).flatMap((group) =>
    group.rooms.map(({ people, room }) => ({
      people: people.map(({ fullName, placedBy }) => `${fullName} (${placedBy})`).sort(),
      room,
    }))
  );
}

async function tripWithRooms(people: [name: string, gender: string][]) {
  const h = await tripHarness();
  await h.setControl("operations.automatic_rooms", "enabled");
  const trip = await h.jobCard();
  await as(h).mutation(api.crm.ops.createHotel, { jobCardId: trip, name: "Synthetic Palace" });
  const ids: Record<string, Id<"travellers">> = {};
  const add = async (fullName: string, gender: string) => {
    const { id } = await as(h).mutation(api.crm.travellers.create, {
      foodPreference: "Veg",
      fullName,
      gender,
      guestType: "Client",
      isMinor: false,
      jobCardId: trip,
      paymentType: "Company Paid",
      roomType: "Twin",
      visaRequired: false,
    });
    ids[fullName] = id;
  };
  for (const [name, gender] of people) {
    await add(name, gender);
  }
  await h.settle();
  return { add, h, ids, trip };
}

describe("rooms", () => {
  test("a man typed into the name of an automatic room of women does not share with one", async () => {
    const { h, ids, trip } = await tripWithRooms([
      ["Anna Aa", "Female"],
      ["Bela Bb", "Female"],
      ["Carl Cc", "Male"],
    ]);
    // The hotel's own "Room 1", typed on the traveller, is not the CRM's.
    await as(h).mutation(api.crm.travellers.update, {
      hotelAllocation: "Room 1",
      travellerId: ids["Carl Cc"],
    });
    await h.settle();
    const mixed = (await rooms(h, trip)).filter(
      ({ people }) =>
        people.some((name) => name.startsWith("Carl")) &&
        people.some((name) => name.includes("automatic"))
    );
    expect(mixed).toEqual([]);
  });

  test("a move taken back puts nobody into a room that is somebody else's by now", async () => {
    const { h, ids, trip } = await tripWithRooms([
      ["Carl Cc", "Male"],
      ["Dave Dd", "Male"],
      ["Anna Aa", "Female"],
    ]);
    const travellerId = ids["Carl Cc"];
    const moved = await as(h).mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId,
    });
    await h.settle();
    await as(h).mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "room", room: "Room 1", seenPeople: [] },
      travellerId: ids["Anna Aa"],
    });
    await h.settle();
    await as(h)
      .mutation(api.crm.rooms.undoMove, {
        before: moved.before,
        press: moved.press,
        seenRoom: moved.room ?? "",
        travellerId,
      })
      .catch(() => undefined);
    await h.settle();
    const mixed = (await rooms(h, trip)).filter(
      ({ people }) =>
        people.some((name) => name.startsWith("Carl")) &&
        people.some((name) => name.startsWith("Anna"))
    );
    expect(mixed).toEqual([]);
  });

  test("late passports do not move anybody staff placed", async () => {
    const { h, ids, trip } = await tripWithRooms([
      ["Carl Cc", "Male"],
      ["Dave Dd", "Male"],
      ["Erik Ee", "Male"],
      ["Finn Ff", "Male"],
    ]);
    await as(h).mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "newRoom" },
      travellerId: ids["Carl Cc"],
    });
    await h.settle();
    const before = (await rooms(h, trip)).find(({ people }) => people[0].startsWith("Carl"));
    await h.drop(
      trip,
      [1, 2, 3, 5, 7].map((index) => passportPage(person(index)))
    );
    const after = (await rooms(h, trip)).find(({ people }) =>
      people.some((name) => name.startsWith("Carl"))
    );
    expect(after).toEqual(before);
  });
});

describe("not for this trip, two at once", () => {
  test("an old screen does not delete a passport a colleague checked meanwhile", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const who = person(1);
    const typed = await h.traveller(trip, { fullName: `${who.given}X ${who.surname}` });
    await h.drop(trip, [passportPage(who)]);
    const [seen] = await h.waiting(trip);
    const opened = await as(h).mutation(api.crm.tripPassports.openWaiting, { fileId: seen.id });
    const saved = await h.as("ops-head").action(api.crm.tripPassportActions.settlePassport, {
      fields: {
        ...opened.fields,
        issueDate: "2023-06-02",
        placeOfBirth: "PUNE",
        placeOfIssue: "PUNE",
      },
      fileId: seen.id,
      givenNames: opened.givenNames,
      revision: opened.revision,
      surname: opened.surname,
      target: { kind: "existing", travellerId: typed },
    });
    expect(saved).toMatchObject({ notCheckedBecause: null, status: "saved" });
    await as(h)
      .mutation(api.crm.tripPassports.notForThisTrip, {
        fileId: seen.id,
        revision: seen.revision,
      })
      .catch(() => undefined);
    await h.settle();
    expect((await passportOf(h, typed))?.checkStatus).toBe("verified");
  });

  test("taken off while Drive is still saving it: nothing is left anywhere", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    await h.send(dropId, passportBytes(passportPage(person(1))));
    let isDone = false;
    h.drive.state.beforeRequest = async (input) => {
      if (!isDone && String(input).includes("/session/")) {
        isDone = true;
        const [file] = await h.all("tripPassportFiles");
        await as(h).mutation(api.crm.tripPassports.notForThisTrip, {
          fileId: file._id,
          revision: file.revision,
        });
      }
    };
    await h.settle();
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
    await h.settle();
    expect(isDone).toBe(true);
    expect(await h.all("tripPassportFiles")).toEqual([]);
    expect(await h.all("travellers")).toEqual([]);
    expect(await h.blobs()).toEqual([]);
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toEqual([]);
  });
});

describe("a wrong click never takes the picture staff uploaded", () => {
  test.each(["markNotPassport", "notForThisTrip"] as const)("%s", async (name) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const who = person(1);
    const typed = await h.traveller(trip, { fullName: `${who.given} ${who.surname}` });
    expect((await upload(h, typed, passportPage(who))).status).toBe(200);
    await h.settle();
    const mine = (await passportOf(h, typed))?.storageId;
    await h.drop(trip, [`${passportPage(who)}\nanother photo`]);
    const file = (await h.all("tripPassportFiles")).find((row) => row.contentHash);
    if (!file) {
      throw new Error("No dropped file");
    }
    await as(h).mutation(api.crm.tripPassports[name], {
      fileId: file._id,
      revision: file.revision,
    });
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    await h.settle();
    const details = await passportOf(h, typed);
    expect(details?.storageId).toBe(mine);
    expect(await picture(h, mine)).toBe(true);
  });
});

describe("what scan retention deletes once it is on", () => {
  test("hand-uploaded pictures too; undated, moved and recent trips keep theirs", async () => {
    const h = await tripHarness();
    const cases = {
      cardMovedBatchOld: { travelEndDate: "2027-12-01", travelStartDate: "2027-11-20" },
      endedDay90: { travelEndDate: "2027-02-12", travelStartDate: "2027-02-01" },
      endedDay91: { travelEndDate: "2027-02-11", travelStartDate: "2027-02-01" },
      postponed: { travelEndDate: "", travelStartDate: "" },
    };
    const guests = new Map<string, Id<"travellers">>();
    for (const [name, dates] of Object.entries(cases)) {
      const trip = await h.jobCard(dates);
      const travelBatchId = await h.t.run((ctx) =>
        name === "cardMovedBatchOld" || name === "postponed"
          ? ctx.db.insert("travelBatches", {
              batchCode: "A",
              batchReference: "A",
              confirmedPax: 1,
              createdAt: Date.now(),
              createdBy: "x",
              jobCardId: trip,
              status: "Open",
              travelEndDate: "2027-01-10",
              travelStartDate: "2027-01-05",
              updatedAt: Date.now(),
            })
          : Promise.resolve(null)
      );
      const guest = await h.traveller(trip, {
        fullName: `Guest ${name}`,
        travelBatchId: travelBatchId ?? undefined,
      });
      expect((await upload(h, guest, "hand made")).status).toBe(200);
      guests.set(name, guest);
    }
    await h.settle();
    vi.setSystemTime(Date.parse("2027-05-13T06:30:00.000Z"));
    await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
    await h.settle();
    const left = await Promise.all(
      [...guests].map(async ([name, id]) => [name, Boolean(await passportOf(h, id))])
    );
    expect(Object.fromEntries(left)).toEqual({
      cardMovedBatchOld: true,
      endedDay90: true,
      endedDay91: false,
      postponed: true,
    });
  });
});

const outbox = (h: TripHarness) =>
  h.t.run((ctx) => ctx.db.query("notificationEmailOutbox").collect());
const bells = async (h: TripHarness) =>
  (await h.t.run((ctx) => ctx.db.query("notifications").collect())).map(({ title }) => title);

describe("emails", () => {
  test("nothing on a whole trip queues one; its notices are bells", async () => {
    const h = await tripHarness();
    await h.setControl("operations.automatic_rooms", "enabled");
    const trip = await h.jobCard();
    await as(h).mutation(api.crm.ops.createHotel, { jobCardId: trip, name: "Synthetic Palace" });
    await h.settle();
    const before = (await outbox(h)).length;
    await h.drop(trip, [passportPage(person(1)), passportPage(person(2)), "no passport"]);
    await h.sweep();
    const [file, other] = await h.all("tripPassportFiles");
    await h.markNotPassport(other._id);
    await as(h).mutation(api.crm.tripPassports.notForThisTrip, {
      fileId: file._id,
      revision: file.revision,
    });
    await h.settle();
    expect((await outbox(h)).length).toBe(before);
    expect(await bells(h)).toEqual(["JC-0001-ES: 2 passports read, 1 needs you"]);
  });

  test("a guessed visa need sends nobody the daily reminder by email", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard({ travelEndDate: "2027-01-15", travelStartDate: "2027-01-12" });
    await h.drop(trip, [passportPage(person(1))]);
    const [guest] = await h.all("travellers");
    expect(guest.notRecordedFields).toContain("visaRequired");
    const before = (await outbox(h)).length;
    await h.t.mutation(internal.crm.workflowNudges.runScheduledNudges, {});
    await h.t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
    const queued = (await outbox(h)).slice(before).map((row) => JSON.stringify(row));
    expect(queued.filter((row) => row.includes("Visa blockers"))).toEqual([]);
  });
});
