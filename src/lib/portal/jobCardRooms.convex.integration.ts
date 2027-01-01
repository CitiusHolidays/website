import { expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import { addPerson, NOW, staff, TODAY, testDb, trip } from "../../../convex/crm/operations.fixture";
import { buildJobCardCommandCenter } from "./jobCardCommandCenter";

type Texts = readonly (string | undefined)[];

/** How many people have a room, as each place that says so counts one and the same trip. */
async function placesThatSay(texts: Texts, cancelled: Texts = []) {
  const t = testDb();
  const [head, jobCardId] = await Promise.all([
    staff(t, "Ops Head", ["Operations Head"]),
    trip(t, "JC-1", { confirmedPax: 9 }),
  ]);
  const stamps = { createdAt: NOW, createdBy: "ops", jobCardId, updatedAt: NOW };
  const add = (hotelAllocation: string | undefined, index: number) =>
    addPerson(head, jobCardId, `Person ${index}`, { hotelAllocation });
  const addHotel = (name: string) =>
    head.as.mutation(api.crm.ops.createHotel, { city: "Goa", jobCardId, name });
  const [going, gone] = await Promise.all([
    Promise.all(texts.map(add)),
    Promise.all(cancelled.map((text, index) => add(text, index + 50))),
    addHotel("Grand"),
    addHotel("Riverside"),
  ]);
  const setTravelling = (travellerId: string) =>
    head.as.mutation(api.crm.rooms.setTravelling, { travellerId, travelling: false });
  await Promise.all(gone.map(setTravelling));
  await t.run(async (ctx) => {
    await Promise.all([
      // The first person's room was given in the rooms panel too: still one person.
      ctx.db.insert("roomingListEntries", {
        ...stamps,
        roomNumber: texts[0],
        roomType: "Twin",
        travellerId: going[0],
      }),
    ]);
  });
  const asked = { jobCardId, today: TODAY };
  const [card, tripPage, check, home] = await Promise.all([
    head.as.query(api.crm.jobCards.getCommandCenter, { jobCardId }),
    head.as.query(api.crm.tripSteps.getTrip, asked),
    head.as.query(api.crm.tripPassports.getDeparture, asked),
    head.as.query(api.crm.dashboard.getHomeDepartures, { referenceDate: TODAY }),
  ]);
  const ofCard = buildJobCardCommandCenter(card).readinessSections.find(
    ({ key }) => key === "hotels"
  );
  const rooms = (tripPage ?? []).flatMap(({ steps }) =>
    steps.filter(({ step }) => step === "rooms")
  );
  return {
    departureCheck: check.travellers - check.roomsMissing,
    home: home.rows[0]?.progress?.rooming,
    jobCard: ofCard?.done,
    tripPage: rooms.reduce((sum, { done }) => sum + done, 0),
  };
}

test("rooms typed on the person are counted alike everywhere, each person once and no hotels", async () => {
  expect(await placesThatSay(["Room 201", "Room 201", "Room 202", undefined, undefined])).toEqual({
    departureCheck: 3,
    home: 3,
    jobCard: 3,
    tripPage: 3,
  });
});

test("nobody has a room on a trip with two hotels and no rooms yet", async () => {
  const { departureCheck, jobCard, tripPage } = await placesThatSay([undefined, undefined]);
  expect([departureCheck, jobCard, tripPage]).toEqual([0, 0, 0]);
});

const ODD: Texts = ["Room 201", "The Grand Hotel", "Twin", undefined];

test("a hotel's name, a kind of room and somebody who cancelled are no room", async () => {
  const { departureCheck, jobCard, tripPage } = await placesThatSay(ODD, ["Room 202"]);
  expect([departureCheck, jobCard, tripPage]).toEqual([1, 1, 1]);
});

// KNOWN FAULT, reported: Home reads a stored total that takes any text for a room. Mending it means
// counting every trip again, so it is not part of this change. Turn this into `test` with the mend.
test.fails("Home counts a hotel's name, a kind of room and somebody who cancelled as no room", async () => {
  expect((await placesThatSay(ODD, ["Room 202"])).home).toBe(1);
});
