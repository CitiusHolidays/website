import { afterEach, describe, expect, test, vi } from "vitest";
import {
  endHarness,
  passportPage,
  person,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { notificationWorkAudience } from "./notificationWorkAudience";

/** Who is reminded of people the CRM added from a passport by itself, and what To do says of them. */
afterEach(endHarness);

const TODAY = "2027-01-04";
/** Leaves in eight days. */
const SOON = { travelEndDate: "2027-01-15", travelStartDate: "2027-01-12" };
/** Runs out two months after the trip. */
const EXPIRING = { ...person(1), expiry: "2027-03-01" };
const TITLES = [
  "Passport validity blocks departure",
  "Ticket blockers before departure",
  "Visa blockers before departure",
];

const WORK = [
  "departure_14d_ticket_not_ready",
  "departure_14d_visa_not_ready",
  "passport_expiry_blocks_departure",
] as const;

/** The run of the next day, and which of the three reminders it put in the outbox. */
async function reminders(h: TripHarness) {
  vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
  const outbox = () => h.t.run((ctx) => ctx.db.query("notificationEmailOutbox").collect());
  const before = (await outbox()).length;
  await h.t.mutation(internal.crm.workflowNudges.runScheduledNudges, {});
  await h.t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(5));
  const text = JSON.stringify((await outbox()).slice(before));
  return TITLES.filter((title) => text.includes(title));
}

/** What the second look, right before an email leaves, says of the same three. */
const pending = (h: TripHarness, trip: Id<"jobCards">) =>
  h.t.run(async (ctx) => {
    const audiences = await Promise.all(
      WORK.map((key) => notificationWorkAudience(ctx, key, "jobCard", trip))
    );
    return WORK.filter((_, index) => audiences[index].length > 0);
  });

/** A trip that leaves soon, with somebody to remind of its tickets. */
const soonTrip = (h: TripHarness) => h.jobCard({ ...SOON, ticketingOwnerId: h.staffIds.ticketing });

async function toDo(h: TripHarness, trip: Id<"jobCards">) {
  const [group] =
    (await h
      .as("operations")
      .query(api.crm.tripSteps.getTrip, { jobCardId: trip, today: TODAY })) ?? [];
  return (group?.steps ?? [])
    .flatMap(({ needs, underWay }) => [...needs, ...underWay])
    .filter(({ code }) => /_(expiring|ticketing)$/.test(code))
    .map(({ code, count }) => `${code} ${count}`);
}

const countsMatch = async (h: TripHarness, trip: Id<"jobCards">) =>
  (await h.t.query(internal.crm.tripCounts.checkTrip, { jobCardId: trip })).matches;

describe("somebody added from a passport", () => {
  test("no reminder about them, and To do says what is missing, until staff touch them", async () => {
    const h = await tripHarness();
    const trip = await soonTrip(h);
    await h.drop(trip, [passportPage(EXPIRING)]);
    expect(await toDo(h, trip)).toEqual(["passports_expiring 1", "waiting_for_ticketing 1"]);
    expect(await countsMatch(h, trip)).toBe(true);
    expect(await reminders(h)).toEqual([]);
    expect(await pending(h, trip)).toEqual([]);

    const [guest] = await h.all("travellers");
    await h
      .as("operations")
      .mutation(api.crm.travellers.update, { foodPreference: "Jain", travellerId: guest._id });
    // To do goes on saying it: nobody counts on a reminder email.
    expect(await toDo(h, trip)).toEqual(["passports_expiring 1", "waiting_for_ticketing 1"]);
    expect(await countsMatch(h, trip)).toBe(true);
    // From now on as for anybody staff added; the visa is still a guess.
    expect(await reminders(h)).toEqual([
      "Passport validity blocks departure",
      "Ticket blockers before departure",
    ]);
    expect(await pending(h, trip)).toEqual([
      "departure_14d_ticket_not_ready",
      "passport_expiry_blocks_departure",
    ]);
  });

  test("a passport that is good for years gives no expiry line", async () => {
    const h = await tripHarness();
    const trip = await soonTrip(h);
    await h.drop(trip, [passportPage(person(2))]);
    expect(await toDo(h, trip)).toEqual(["waiting_for_ticketing 1"]);
  });

  test("people staff added keep their reminders, whoever stands beside them", async () => {
    const h = await tripHarness();
    const trip = await soonTrip(h);
    await h.traveller(trip, { fullName: "Typed Person" });
    await h.drop(trip, [passportPage(EXPIRING)]);
    expect(await reminders(h)).toEqual(["Ticket blockers before departure"]);
  });
});

test("an expiry date read by itself on somebody staff added brings no reminder; one they had does; To do says both", async () => {
  const h = await tripHarness();
  const trip = await soonTrip(h);
  const fullName = `${EXPIRING.given} ${EXPIRING.surname}`;
  const travellerId = await h.traveller(trip, { fullName, ticketStatus: "Issued" });
  await h.drop(trip, [passportPage(EXPIRING)]);
  expect((await h.all("travellers"))[0].passportExpiryDate).toBe(EXPIRING.expiry);
  expect(await toDo(h, trip)).toEqual(["passports_expiring 1"]);
  expect(await reminders(h)).toEqual([]);

  const other = await soonTrip(h);
  await h.t.run((ctx) => ctx.db.delete("travellers", travellerId));
  await h.traveller(other, {
    fullName,
    passportExpiryDate: EXPIRING.expiry,
    ticketStatus: "Issued",
  });
  await h.drop(other, [passportPage(EXPIRING)]);
  expect(await toDo(h, other)).toEqual(["passports_expiring 1"]);
  expect(await reminders(h)).toEqual(["Passport validity blocks departure"]);
});
