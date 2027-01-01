import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { actor, addTraveller, harness, NOW, type STAFF, seed, tripAs } from "./appTrip.fixture";

// What Operations set up on the Job Card reaches the right travellers and tour managers: hotels,
// flights, contacts and office announcements. Each test also checks who must not see it.

async function setup(options?: { pilot?: boolean }) {
  const t = harness();
  const ids = await seed(t, options);
  const { jobCardId } = ids;
  const ops = actor(t, "ops-head");
  const trip = async (key: "asha" | "ravi") => await tripAs(t, key, ids.tripOf[key]);
  const center = (key: keyof typeof STAFF, surface?: "connect") =>
    actor(t, key).query(api.crm.jobCards.getCommandCenter, { jobCardId, surface });
  return { ...ids, center, ops, t, trip };
}
type Setup = Awaited<ReturnType<typeof setup>>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("hotels", () => {
  test("A traveller sees the trip's hotels and their own batch's, without the office's notes", async () => {
    const f = await setup();
    await f.ops.mutation(api.crm.ops.createHotel, {
      address: " Rajbagh, Srinagar ",
      checkInDate: "2026-12-11",
      checkOutDate: "2026-12-12",
      city: "Srinagar",
      jobCardId: f.jobCardId,
      mapPlace: "The Lalit Srinagar",
      name: "The Lalit",
      phone: "+91 11 4000 0000",
      specialInstructions: "SECRET net rate 9,000",
      travellerNote: "Breakfast from 07:00",
    });
    const { id } = await f.ops.mutation(api.crm.ops.createHotel, {
      checkInDate: "2026-12-10",
      jobCardId: f.jobCardId,
      name: "Batch two hotel",
      travelBatchId: f.batchB,
    });
    const lalit = {
      address: "Rajbagh, Srinagar",
      checkInDate: "2026-12-11",
      checkOutDate: "2026-12-12",
      city: "Srinagar",
      mapPlace: "The Lalit Srinagar",
      name: "The Lalit",
      note: "Breakfast from 07:00",
      phone: "+91 11 4000 0000",
    };
    const asha = await f.trip("asha");
    expect(asha?.stays).toMatchObject([lalit]);
    expect(JSON.stringify(asha)).not.toContain("SECRET");
    expect((await f.trip("ravi"))?.stays?.map(({ name }) => name)).toEqual([
      "Batch two hotel",
      "The Lalit",
    ]);

    // "" takes the hotel back to the whole trip; a field left out stays.
    await f.ops.mutation(api.crm.ops.updateHotel, { hotelId: id, phone: "112", travelBatchId: "" });
    expect((await f.trip("asha"))?.stays?.[0]).toMatchObject({
      name: "Batch two hotel",
      phone: "112",
    });
  });

  test("A hotel is made with its early check-in and late check-out, and without them by an older page", async () => {
    const f = await setup();
    const make = async (args: { earlyCheckIn?: boolean; lateCheckout?: boolean; name: string }) => {
      const { id } = await f.ops.mutation(api.crm.ops.createHotel, {
        ...args,
        jobCardId: f.jobCardId,
      });
      const row = await f.ops.query(api.crm.ops.getHotelListRow, { hotelId: id });
      return [row?.earlyCheckIn, row?.lateCheckout];
    };
    expect(await make({ earlyCheckIn: true, lateCheckout: false, name: "Early" })).toEqual([
      true,
      false,
    ]);
    expect(await make({ lateCheckout: true, name: "Late" })).toEqual([false, true]);
    expect(await make({ name: "From an older page" })).toEqual([false, false]);
  });

  test("A hotel saved before these fields still shows, and a batch of another trip is refused", async () => {
    const f = await setup();
    await f.t.run((ctx) =>
      ctx.db.insert("hotels", {
        createdAt: NOW,
        createdBy: "synthetic",
        jobCardId: f.jobCardId,
        name: "Old row",
        updatedAt: NOW,
      })
    );
    expect((await f.trip("asha"))?.stays).toMatchObject([
      { address: null, checkInDate: null, name: "Old row", note: null },
    ]);
    const strangerBatch = await f.t.run(async (ctx) => {
      const { _creationTime, _id, ...job } = (await ctx.db.get("jobCards", f.jobCardId)) ?? {};
      const {
        _creationTime: _at,
        _id: _batch,
        ...batch
      } = (await ctx.db.get("travelBatches", f.batchA)) ?? {};
      // SAFETY: Copies of the two seeded rows, without their system fields.
      const jobCardId = await ctx.db.insert("jobCards", { ...job, jobCode: "JC-OTHER" } as never);
      // SAFETY: The seeded Travel Batch without its system fields, moved to the copied Job Card.
      return await ctx.db.insert("travelBatches", { ...batch, jobCardId } as never);
    });
    await expect(
      f.ops.mutation(api.crm.ops.createHotel, {
        jobCardId: f.jobCardId,
        name: "Wrong batch",
        travelBatchId: strangerBatch,
      })
    ).rejects.toThrow("Travel Batch");
  });
});

async function flight(
  f: Setup,
  name: string,
  {
    date,
    legs = [],
    seats = [],
    travelBatchId,
  }: {
    date: string;
    legs?: [from: string, to: string, date: string][];
    seats?: Id<"travellers">[];
    travelBatchId?: Id<"travelBatches">;
  }
) {
  await f.t.run(async (ctx) => {
    const row = { createdAt: NOW, createdBy: "synthetic", jobCardId: f.jobCardId, updatedAt: NOW };
    const flightGroupId = await ctx.db.insert("flightGroups", {
      ...row,
      airline: "IndiGo",
      departureDate: date,
      flightNumber: name,
      name,
      route: "DEL - SXR",
      totalSeats: 10,
      travelBatchId,
    });
    await Promise.all([
      ...legs.map(([origin, destination, dateLabel], segmentIndex) =>
        ctx.db.insert("flightSegments", {
          ...row,
          airline: "IndiGo",
          arriveTime: "10:15",
          dateLabel,
          departTime: "08:45",
          destination,
          flightGroupId,
          flightNumber: `${name}-${segmentIndex + 1}`,
          importKey: `${name}-${segmentIndex}`,
          origin,
          segmentIndex,
          sourceGroupIndex: 0,
          sourceSheet: "synthetic",
        })
      ),
      ...seats.map((travellerId, index) =>
        ctx.db.insert("seatAllocations", {
          ...row,
          flightGroupId,
          notes: "SECRET seat note",
          seatNumber: `${index + 1}A`,
          status: "Assigned",
          travellerId,
        })
      ),
    ]);
  });
}

describe("flights", () => {
  const numbers = (trip: Awaited<ReturnType<Setup["trip"]>>) =>
    trip?.flights?.map(({ flightNumber }) => flightNumber);

  test("An assigned seat says which flight is whose, leg by leg", async () => {
    const f = await setup();
    await flight(f, "6E100", {
      date: "Wed 9 Dec",
      legs: [
        ["BOM", "DEL", "Wed 9 Dec"],
        ["DEL", "SXR", "Wed 9 Dec"],
      ],
      seats: [f.travellerOf.asha],
    });
    await flight(f, "6E200", { date: "Wed 9 Dec", seats: [f.travellerOf.ravi] });
    const asha = await f.trip("asha");
    expect(asha?.flights).toMatchObject([
      {
        airline: "IndiGo",
        arriveTime: "10:15",
        date: "2026-12-09",
        dateLabel: null,
        departTime: "08:45",
        flightNumber: "6E100-1",
        from: "BOM",
        to: "DEL",
      },
      { flightNumber: "6E100-2", from: "DEL", to: "SXR" },
    ]);
    expect(JSON.stringify(asha)).not.toContain("SECRET");
    // A group without imported legs shows as one flight, from its route.
    expect((await f.trip("ravi"))?.flights).toMatchObject([
      { date: "2026-12-09", departTime: null, flightNumber: "6E200", from: "DEL", to: "SXR" },
    ]);
  });

  test("Without a seat: the batch's flight, or the trip's only one, never a guess", async () => {
    const f = await setup();
    await flight(f, "TRIP-A", { date: "2026-12-09" });
    await flight(f, "TRIP-B", { date: "2026-12-09" });
    await flight(f, "HOME", { date: "2026-12-12" });
    await flight(f, "B02", { date: "2026-12-10", travelBatchId: f.batchB });
    await flight(f, "LATE", { date: "2026-12-13", seats: [f.travellerOf.ravi] });
    expect(numbers(await f.trip("asha"))).toEqual(["HOME"]);
    expect(numbers(await f.trip("ravi"))).toEqual(["B02", "HOME", "LATE"]);
  });
});

describe("contacts", () => {
  const agent = {
    name: "Synthetic Agent",
    phone: "+91 194 000 0000",
    role: "Local agent",
    shownToTravellers: true,
  };

  test("Travellers get those marked for them; tour managers get all", async () => {
    const f = await setup();
    const save = (contact: typeof agent & { contactId?: string }) =>
      f.ops.mutation(api.crm.tripContacts.save, { ...contact, jobCardId: f.jobCardId });
    const { id } = await save(agent);
    await save({ ...agent, name: "Coach owner", phone: "108", shownToTravellers: false });
    const { shownToTravellers: _shown, ...forTravellers } = agent;
    expect((await f.trip("asha"))?.localContacts).toEqual([{ ...forTravellers, id }]);
    expect((await f.center("tm", "connect")).localContacts).toMatchObject([
      { ...agent, id },
      { name: "Coach owner", shownToTravellers: false },
    ]);

    await save({ ...agent, contactId: id, shownToTravellers: false });
    expect((await f.trip("asha"))?.localContacts).toEqual([]);
    await f.ops.mutation(api.crm.tripContacts.remove, { contactId: id, jobCardId: f.jobCardId });
    expect(await f.ops.query(api.crm.tripContacts.list, { jobCardId: f.jobCardId })).toMatchObject([
      { name: "Coach owner" },
    ]);
  });

  test("A change made on an older copy is refused, and says so", async () => {
    const f = await setup();
    const { jobCardId } = f;
    const save = (contact: typeof agent, on: { contactId?: string; seen?: typeof agent } = {}) =>
      f.ops.mutation(api.crm.tripContacts.save, { ...contact, ...on, jobCardId });
    const stored = () => f.ops.query(api.crm.tripContacts.list, { jobCardId });
    const { id: contactId } = await save(agent);
    const theirs = { ...agent, phone: "112" };
    await save(theirs, { contactId, seen: agent });

    const refused = "Someone else changed this contact";
    await expect(save({ ...agent, phone: "108" }, { contactId, seen: agent })).rejects.toThrow(
      refused
    );
    await expect(
      save({ ...agent, shownToTravellers: false }, { contactId, seen: agent })
    ).rejects.toThrow(refused);
    await expect(
      f.ops.mutation(api.crm.tripContacts.remove, { contactId, jobCardId, seen: agent })
    ).rejects.toThrow(refused);
    expect(await stored()).toEqual([{ ...theirs, id: contactId }]);

    // Made on what is there now, it goes through, and so does a page that names nothing.
    const hidden = { ...theirs, shownToTravellers: false };
    await save(hidden, { contactId, seen: theirs });
    expect(await stored()).toEqual([{ ...hidden, id: contactId }]);
    await save(agent, { contactId });
    await f.ops.mutation(api.crm.tripContacts.remove, { contactId, jobCardId, seen: agent });
    expect(await stored()).toEqual([]);
  });

  test("Only Operations keep them, with a real name and number", async () => {
    const f = await setup();
    const args = { ...agent, jobCardId: f.jobCardId };
    await expect(actor(f.t, "sales").mutation(api.crm.tripContacts.save, args)).rejects.toThrow();
    await expect(actor(f.t, "tm").mutation(api.crm.tripContacts.save, args)).rejects.toThrow();
    for (const wrong of [
      { name: " " },
      { phone: "ask reception" },
      { phone: "12" },
      { role: "" },
    ]) {
      await expect(
        f.ops.mutation(api.crm.tripContacts.save, { ...args, ...wrong })
      ).rejects.toThrow();
    }
  });
});

describe("announcements from the office", () => {
  const send = (
    f: Setup,
    expectedRecipientCount: number,
    more: {
      body?: string;
      clientAnnouncementId?: string;
      travelBatchId?: string;
      travellerIds?: string[];
    } = {}
  ) =>
    f.ops.mutation(api.crm.officeAnnouncements.send, {
      body: "Coaches leave at 08:30",
      clientAnnouncementId: "office-1",
      expectedRecipientCount,
      jobCardId: f.jobCardId,
      ...more,
    });
  const texts = (rows: { body: string }[] | undefined) => rows?.map(({ body }) => body);

  test("The confirm step's count is who gets it, in the app and in Connect", async () => {
    const f = await setup();
    const { jobCardId } = f;
    expect(await f.ops.query(api.crm.officeAnnouncements.preview, { jobCardId })).toEqual({
      recipientCount: 2,
      withAppCount: 2,
    });
    await expect(send(f, 3)).rejects.toThrow("now go to 2");
    const first = await send(f, 2);
    expect(await send(f, 2)).toEqual(first);
    await expect(send(f, 2, { body: "Changed" })).rejects.toThrow("cannot change");

    expect((await f.trip("asha"))?.announcements).toMatchObject([
      { authorName: "Synthetic Ops Head", body: "Coaches leave at 08:30" },
    ]);
    // The tour manager holds B01 only, so they are told about one traveller.
    expect((await f.center("tm", "connect")).officeAnnouncements).toMatchObject([
      { body: "Coaches leave at 08:30", groupCode: null, recipientCount: 1 },
    ]);
    expect((await f.center("ops-head")).officeAnnouncements).toBeUndefined();
    const rows = await f.t.run((ctx) => ctx.db.query("fieldAnnouncements").collect());
    expect(rows).toMatchObject([{ audience: "trip", source: "office" }]);
  });

  test("One batch, or chosen travellers, and nobody else", async () => {
    const f = await setup();
    await send(f, 1, { travelBatchId: f.batchB });
    await send(f, 1, {
      body: "Only you",
      clientAnnouncementId: "office-2",
      travellerIds: [f.travellerOf.asha],
    });
    expect(texts((await f.trip("asha"))?.announcements)).toEqual(["Only you"]);
    expect(texts((await f.trip("ravi"))?.announcements)).toEqual(["Coaches leave at 08:30"]);
    expect(texts((await f.center("tm", "connect")).officeAnnouncements)).toEqual(["Only you"]);
    const rows = await f.t.run((ctx) => ctx.db.query("fieldAnnouncements").collect());
    expect(rows.map(({ audience }) => audience)).toEqual([undefined, undefined]);
    // Someone who dropped out is not silently left off a chosen list.
    await f.t.run((ctx) =>
      ctx.db.patch("travellers", f.travellerOf.asha, { lastMinuteDrop: true })
    );
    await expect(
      send(f, 1, { clientAnnouncementId: "office-3", travellerIds: [f.travellerOf.asha] })
    ).rejects.toThrow("no longer travelling");
  });

  test("Nobody but the chosen sees it: not the others, not an organizer, whoever is chosen", async () => {
    const f = await setup();
    const organizer = f.t.withIdentity({
      issuer: "https://day-plans.test",
      subject: "organizer",
      tokenIdentifier: "https://day-plans.test|organizer",
    });
    const tripId = await f.t.run((ctx) =>
      ctx.db.insert("customerJourneyEntitlements", {
        authUserId: "https://day-plans.test|organizer",
        capabilities: ["view_confirmed_trip"],
        createdAt: NOW,
        jobCardId: f.jobCardId,
        role: "organizer",
        source: "crm_operator_grant",
        updatedAt: NOW,
      })
    );
    const { asha, ravi } = f.travellerOf;
    await send(f, 2);
    await send(f, 1, { body: "Only you", clientAnnouncementId: "one", travellerIds: [asha] });
    // Everyone, ticked by name, is still not a message to the whole trip.
    await send(f, 2, {
      body: "You two",
      clientAnnouncementId: "two",
      travellerIds: [ravi, asha, asha],
    });
    const seen = await organizer.query(api.customerApp.getMyTrip, { referenceNow: NOW, tripId });
    expect(texts(seen?.announcements)).toEqual(["Coaches leave at 08:30"]);
    expect(texts((await f.trip("ravi"))?.announcements)).not.toContain("Only you");
    expect(texts((await f.trip("asha"))?.announcements)).toContain("Only you");
  });

  test("Those who can be chosen are this trip's, without who dropped out; the count is asked again", async () => {
    const f = await setup();
    const { jobCardId } = f;
    const zoya = await addTraveller(f.t, jobCardId, { fullName: "zoya" });
    const names = async () =>
      (await f.ops.query(api.crm.officeAnnouncements.choices, { jobCardId })).map(
        ({ fullName }) => fullName
      );
    expect(await names()).toEqual(["asha", "ravi", "zoya"]);
    const choice = { clientAnnouncementId: "c", travellerIds: [f.travellerOf.asha, zoya] };
    await expect(send(f, 3, choice)).rejects.toThrow("now go to 2");
    await f.t.run((ctx) =>
      ctx.db.patch("travellers", zoya, {
        cancellation: true,
      })
    );
    expect(await names()).toEqual(["asha", "ravi"]);
    await expect(send(f, 2, choice)).rejects.toThrow("no longer travelling");

    const elsewhere = await f.t.run(async (ctx) => {
      const { _creationTime, _id, ...job } = (await ctx.db.get("jobCards", jobCardId)) ?? {};
      // SAFETY: a copy of the seeded row, without its system fields.
      return await ctx.db.insert("jobCards", { ...job, jobCode: "JC-OTHER" } as never);
    });
    const stranger = await addTraveller(f.t, elsewhere, { fullName: "stranger" });
    await expect(send(f, 1, { ...choice, travellerIds: [stranger] })).rejects.toThrow();
    expect(await f.t.run((ctx) => ctx.db.query("fieldAnnouncements").collect())).toEqual([]);
  });

  test("Staff see later who it went to, also after someone is deleted, and nobody else can", async () => {
    const f = await setup();
    const { jobCardId, travellerOf } = f;
    const [{ id }, whole] = await Promise.all([
      send(f, 2, { travellerIds: [travellerOf.ravi, travellerOf.asha] }),
      send(f, 2, { clientAnnouncementId: "whole" }),
    ]);
    const { page } = await f.ops.query(api.crm.fieldSync.listAnnouncements, {
      jobCardId,
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(new Map(page.map((row) => [row.id, row.chosen]))).toEqual(
      new Map([
        [id, true],
        [whole.id, false],
      ])
    );
    const read = async (key: "ops-head" | "ops-other" | "sales" | "tm") =>
      await actor(f.t, key).query(api.crm.officeAnnouncements.sentTo, { announcementId: id });
    const { gone, people } = await read("ops-head");
    expect([gone, people.map(({ fullName }) => fullName)]).toEqual([0, ["asha", "ravi"]]);
    await f.t.run((ctx) => ctx.db.delete("travellers", travellerOf.ravi));
    expect(await read("ops-head")).toMatchObject({ gone: 1, people: [{ fullName: "asha" }] });
    // The same people who can open the Sent list, and no others.
    for (const key of ["ops-other", "sales", "tm"] as const) {
      const list = actor(f.t, key).query(api.crm.fieldSync.listAnnouncements, {
        jobCardId,
        paginationOpts: { cursor: null, numItems: 10 },
      });
      const canList = await list.then(
        () => true,
        () => false
      );
      const canRead = await read(key).then(
        () => true,
        () => false
      );
      expect([key, canRead]).toEqual([key, canList]);
    }
    await expect(read("tm")).rejects.toThrow("FORBIDDEN");
    await expect(
      actor(f.t, "tm").query(api.crm.officeAnnouncements.choices, { jobCardId })
    ).rejects.toThrow("FORBIDDEN");
  });

  describe("a tour manager's list", () => {
    /** Written straight to the table, each a second after the one before. */
    const store = (
      f: Setup,
      bodies: { body: string; to: "asha" | "ravi" }[],
      recipients = (id: Id<"travellers">) => [id]
    ) =>
      f.t.run(async (ctx) => {
        const author = await ctx.db.query("staffUsers").first();
        if (!author) {
          throw new Error("The fixture has no staff");
        }
        await Promise.all(
          bodies.map(({ body, to }, index) =>
            ctx.db.insert("fieldAnnouncements", {
              authorName: "Office",
              authorStaffId: author._id,
              body,
              clientAnnouncementId: body,
              createdAt: NOW,
              jobCardId: f.jobCardId,
              recipientTravellerIds: recipients(f.travellerOf[to]),
              seenByTravellerIds: [],
              sharedAt: NOW + index * 1000,
              source: "office",
              travelBatchId: to === "asha" ? f.batchA : f.batchB,
              updatedAt: NOW,
            })
          )
        );
      });
    const many = (count: number, to: "asha" | "ravi") =>
      Array.from({ length: count }, (_, index) => ({ body: `${to} ${index}`, to }));

    test("Finds theirs behind many newer ones for another group", async () => {
      const f = await setup();
      await store(f, [{ body: "For B01", to: "asha" }, ...many(60, "ravi")]);
      const center = await f.center("tm", "connect");
      expect(texts(center.officeAnnouncements)).toEqual(["For B01"]);
      expect(center).not.toHaveProperty("officeAnnouncementsMore");
    });

    test("Has the newest 50 of their own, and says when there are older ones", async () => {
      const f = await setup();
      await store(f, many(50, "asha"));
      const full = await f.center("tm", "connect");
      expect(full.officeAnnouncements).toHaveLength(50);
      expect(full).not.toHaveProperty("officeAnnouncementsMore");
      await store(f, [{ body: "One more", to: "asha" }]);
      const over = await f.center("tm", "connect");
      expect(over.officeAnnouncements).toHaveLength(50);
      expect(over.officeAnnouncementsMore).toBe(true);
    });

    test("Stops looking past other groups' announcements at a limit, and says so", async () => {
      const f = await setup();
      await store(f, [{ body: "For B01", to: "asha" }, ...many(500, "ravi")]);
      const byCount = await f.center("tm", "connect");
      expect([byCount.officeAnnouncements, byCount.officeAnnouncementsMore]).toEqual([[], true]);

      const large = await setup();
      await store(large, [{ body: "For B01", to: "asha" }, ...many(51, "ravi")], (id) =>
        Array.from({ length: 2000 }, () => id)
      );
      const bySize = await large.center("tm", "connect");
      expect([bySize.officeAnnouncements, bySize.officeAnnouncementsMore]).toEqual([[], true]);
    });
  });

  test("Only Operations send, and only while the trip is open in the app", async () => {
    const f = await setup();
    const args = {
      body: "Hello",
      clientAnnouncementId: "x",
      expectedRecipientCount: 2,
      jobCardId: f.jobCardId,
    };
    for (const key of ["sales", "tm"] as const) {
      await expect(
        actor(f.t, key).mutation(api.crm.officeAnnouncements.send, args)
      ).rejects.toThrow();
    }
    await expect(send(await setup({ pilot: false }), 2)).rejects.toThrow();
  });
});
