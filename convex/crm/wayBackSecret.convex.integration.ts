import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { isRuntimeFunction } from "../lib/runtimeValues";
import { modules } from "../test.setup";
import { addPerson, batch, NOW, settle, staff, TODAY, testDb, trip } from "./operations.fixture";

/** `travellers.lastChanges` holds what people had before. It never leaves the server. */
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Their answers are open, and they read sign-ins, bookings, tours and saved filters, never a traveller. */
const NEVER_READ_A_TRAVELLER = new Set([
  "./betterAuth/adapter.ts",
  "./bookings.ts",
  "./crm/savedViews.ts",
  "./trips.ts",
]);

interface PublicFunction {
  exportReturns: () => string;
  isPublic: true;
}
const isPublicFunction = <Value>(value: Value): value is PublicFunction & Value =>
  isRuntimeFunction(value) &&
  "isPublic" in value &&
  "exportReturns" in value &&
  isRuntimeFunction(value.exportReturns);

test("No public function may answer with the marks: each declares its answer, and none names them", async () => {
  const loaded = await Promise.all(
    Object.entries(modules)
      .filter(([path]) => !path.includes("_generated"))
      .map(async ([path, load]) => [path, await load().catch(() => null)] as const)
  );
  const answers = loaded.flatMap(([path, module]) =>
    Object.entries(module ?? {}).flatMap(([name, value]) =>
      isPublicFunction(value) ? [{ answer: value.exportReturns(), name: `${path}:${name}` }] : []
    )
  );
  expect(answers.length).toBeGreaterThan(300);
  // Convex refuses an answer with a field the declared one does not have, so these are the whole story.
  expect(answers.filter(({ answer }) => answer.includes("lastChanges"))).toEqual([]);
  const open = answers.filter(({ answer }) => answer === "null" || answer.includes('"any"'));
  const files = new Set(open.map(({ name }) => name.slice(0, name.lastIndexOf(":"))));
  expect([...files].filter((path) => !NEVER_READ_A_TRAVELLER.has(path))).toEqual([]);
});

test("Whoever reads people gets ids of presses and no earlier value", async () => {
  const t = testDb();
  const [head, jobCardId] = [await staff(t, "Head", ["Operations Head"]), await trip(t, "JC-1")];
  const [id, group] = [
    await addPerson(head, jobCardId, "Asha", { hotelAllocation: "Old Room 99" }),
    await batch(t, jobCardId, "B"),
  ];
  const change = (values: { press?: string; travelBatchId?: string; travelHub?: string }) =>
    head.as.mutation(api.crm.travellers.updateMany, { ...values, travellerIds: [id] });
  await change({ travelHub: "Earlier Place" });
  await change({ press: "press-1", travelHub: "Delhi" });
  await change({ travelBatchId: group });
  await settle(t);
  const saved = await t.run((ctx) => ctx.db.get("travellers", id));
  expect(JSON.stringify(saved?.lastChanges)).toContain("Earlier Place");

  const readers = await Promise.all(
    (["Operations Head", "Ticketing", "Tour Manager", "Sales", "Accounts"] as const).map((role) =>
      staff(t, `Some ${role}`, [role])
    )
  );
  const paginationOpts = { cursor: null, numItems: 50 };
  for (const { as } of readers) {
    const answers = await Promise.all(
      [
        as.query(api.crm.travellers.listPage, { paginationOpts }),
        as.query(api.crm.travellers.getListRow, { travellerId: id }),
        as.query(api.crm.rooms.getTripRooms, { jobCardId }),
        as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }),
        as.query(api.crm.visa.getForTraveller, { travellerId: id }),
        as.query(api.crm.jobCards.listPage, { paginationOpts }),
      ].map((answer) => Promise.resolve(answer).catch(() => null))
    );
    const text = JSON.stringify(answers);
    expect(text).not.toContain("lastChanges");
    expect(text).not.toContain("Earlier Place");
    expect(text).not.toContain("Old Room 99");
  }
  const row = await head.as.query(api.crm.travellers.getListRow, { travellerId: id });
  expect(row?.changedBy).toMatchObject({ travelHub: "press-1" });
});
