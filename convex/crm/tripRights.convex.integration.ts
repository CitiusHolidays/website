import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { ALL_ROLES, type StaffRole } from "./lib/rolePolicy";
import { batch, NOW, staff, type TestDb, TODAY, testDb, trip } from "./operations.fixture";

// Synthetic people only. What the pages offer of groups and hotels, beside what the server answers.
const stamps = { createdAt: NOW, createdBy: "accounts", updatedAt: NOW };

/** Every role alone, and with Tour Manager, which is where a trip can be held in part. */
const MIXES: StaffRole[][] = [
  ...ALL_ROLES.map((role) => [role]),
  ...ALL_ROLES.filter((role) => role !== "Tour Manager").map((role): StaffRole[] => [
    role,
    "Tour Manager",
  ]),
  ["Operations Head", "Operations Cement", "Tour Manager"],
];

/** Every way to hold a trip, by what of the Job Card names the person. */
const HOLDS = {
  collaborator: (id: Id<"staffUsers">) => ({ collaboratorStaffIds: [id] }),
  contracting: (id: Id<"staffUsers">) => ({ contractingOwnerId: id }),
  creator: (_id: Id<"staffUsers">, name: string) => ({
    createdBy: `https://operations.test|${name}`,
  }),
  leadsNorth: (id: Id<"staffUsers">) => ({ assignedTourManagerStaffIds: [id] }),
  leadsTrip: (id: Id<"staffUsers">) => ({ assignedTourManagerStaffIds: [id] }),
  none: () => ({}),
  operations: (id: Id<"staffUsers">) => ({ operationsOwnerId: id }),
  operationsByName: (_id: Id<"staffUsers">, name: string) => ({ operationsOwnerName: name }),
  ticketing: (id: Id<"staffUsers">) => ({ ticketingOwnerId: id }),
} satisfies Record<string, (id: Id<"staffUsers">, name: string) => Partial<Doc<"jobCards">>>;
type Hold = keyof typeof HOLDS;

async function office(t: TestDb, roles: StaffRole[], hold: Hold) {
  const [person, jobCardId] = await Promise.all([staff(t, "Asha", roles), trip(t, "JC-1")]);
  await t.run((ctx) => ctx.db.patch("jobCards", jobCardId, HOLDS[hold](person.id, "Asha")));
  const [north, south] = await Promise.all([batch(t, jobCardId, "N"), batch(t, jobCardId, "S")]);
  const hotels = await t.run(async (ctx) => {
    if (hold === "leadsNorth" || hold === "leadsTrip") {
      await ctx.db.insert("tourManagerAssignments", {
        ...stamps,
        callingStatus: "Pending",
        jobCardId,
        name: "Asha",
        staffId: person.id,
        status: "Assigned",
        travelBatchId: hold === "leadsNorth" ? north : undefined,
      });
    }
    const add = (travelBatchId?: Id<"travelBatches">) =>
      ctx.db.insert("hotels", { ...stamps, jobCardId, name: "Palm", travelBatchId });
    return [await add(), await add(north), await add(south)];
  });
  return { hotels, jobCardId, north, person, south };
}

/**
 * The groups of the trip as the Operations pages get them, or null for who may not open those. Accounts
 * can hold a Job Card all the same, and changes its groups on its own page.
 */
async function groupsSeenBy({ jobCardId, person }: Awaited<ReturnType<typeof office>>) {
  try {
    return await person.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY });
  } catch {
    return null;
  }
}

/** "yes", or the words of the refusal. */
async function answerOf(call: () => Promise<object>) {
  try {
    await call();
    return "yes";
  } catch (error) {
    const data = error instanceof Error && "data" in error ? error.data : undefined;
    return String(data ?? error);
  }
}

/** What the server says to each press, in turn, since they share one trip. */
async function answersTo({
  hotels,
  jobCardId,
  north,
  person,
  south,
}: Awaited<ReturnType<typeof office>>) {
  const { as } = person;
  const places = [
    { hotelId: hotels[0], travelBatchId: undefined },
    { hotelId: hotels[1], travelBatchId: north },
    { hotelId: hotels[2], travelBatchId: south },
  ];
  const answers: string[] = [];
  const ask = async (call: () => Promise<object>) => {
    answers.push(await answerOf(call));
  };
  await ask(() =>
    as.mutation(api.crm.jobCards.updateTravelBatch, { confirmedPax: 2, travelBatchId: north })
  );
  await ask(() =>
    as.mutation(api.crm.jobCards.updateTravelBatch, { confirmedPax: 2, travelBatchId: south })
  );
  await ask(() => as.mutation(api.crm.jobCards.createTravelBatch, { jobCardId }));
  for (const { hotelId, travelBatchId } of places) {
    await ask(() =>
      as.mutation(api.crm.ops.createHotel, { jobCardId, name: "New", travelBatchId })
    );
    await ask(() => as.mutation(api.crm.ops.updateHotel, { city: "Ubud", hotelId: hotelId ?? "" }));
    await ask(() => as.mutation(api.crm.ops.removeHotel, { hotelId: hotelId ?? "" }));
  }
  return answers;
}

// SAFETY: these are the very keys of `HOLDS`.
for (const hold of Object.keys(HOLDS) as Hold[]) {
  test(`what a page offers is what the server takes, for every role: ${hold}`, {
    timeout: 60_000,
  }, async () => {
    for (const roles of MIXES) {
      const desk = await office(testDb(), roles, hold);
      const who = `${roles.join("+")} ${hold}`;
      const groups = await groupsSeenBy(desk);
      const answers = await answersTo(desk);
      const isTaken = answers.map((answer) => answer === "yes");
      const [changesNorth, changesSouth, adds, ...hotels] = isTaken;
      // One rule for both groups and a new one, and one for each of the three presses on a hotel.
      expect([changesNorth, changesSouth], who).toEqual([adds, adds]);
      const [everybodys, ofNorth, ofSouth] = [0, 3, 6].map((from) => {
        const three = hotels.slice(from, from + 3);
        expect(new Set(three).size, who).toBe(1);
        return three[0];
      });
      for (const group of groups ?? []) {
        const ofGroup = group.travelBatchId === desk.north ? ofNorth : ofSouth;
        expect(
          [group.canChangeGroups, group.canChangeTripHotels, group.canChangeHotels],
          `${who}, ${group.batchCode}`
        ).toEqual([adds, everybodys, ofGroup]);
      }
    }
  });
}
