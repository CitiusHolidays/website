import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { ALL_ROLES } from "@convex/crm/lib/rolePolicy";
import {
  batch,
  NOW,
  staff,
  type TestDb,
  TODAY,
  testDb,
  trip,
} from "@convex/crm/operations.fixture";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { mayAddPassports } from "@/lib/portal/tripNeeds";
import { stubServer } from "../../../../test-helpers/fakeGoogleDrive";
import { tripReaderOf } from "./tripReader";

/**
 * Every role, in every way it can hold a trip: the page offers the passport drop exactly where the
 * server takes it. The save is tried for real, with the switch off and with it on.
 */
type StaffRoles = Doc<"staffUsers">["roles"];
const PEOPLE: StaffRoles[] = [
  ...ALL_ROLES.map((role): StaffRoles => [role]),
  ["Operations", "Tour Manager"],
  ["Operations Head", "Tour Manager"],
  ["Accounts Head", "Operations"],
  ["Ticketing", "Sales Cement"],
  ["Contracting Head", "Tour Manager"],
];
const SWITCHED_OFF = "switched off";
/** The drop, and the two it cannot be on without. */
const SWITCHES = [
  "files.trip_passports",
  "jobs.maintain_google_drive",
  "jobs.purge_passport_scans",
] as const;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  stubServer(vi.stubEnv);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const lead = (
  t: TestDb,
  jobCardId: Id<"jobCards">,
  staffId: Id<"staffUsers">,
  travelBatchId?: Id<"travelBatches">
) =>
  t.run(async (ctx) => {
    await ctx.db.insert("tourManagerAssignments", {
      callingStatus: "Pending",
      createdAt: NOW,
      createdBy: "synthetic",
      jobCardId,
      name: "Leader",
      staffId,
      status: "Assigned",
      travelBatchId,
      updatedAt: NOW,
    });
    await ctx.db.patch("jobCards", jobCardId, { assignedTourManagerStaffIds: [staffId] });
  });

/** One trip for every way this person can hold one. */
async function tripsOf(t: TestDb, staffId: Id<"staffUsers">) {
  const trips = new Map([
    ["none", await trip(t, "NONE")],
    ["owner", await trip(t, "OWNER", { operationsOwnerId: staffId })],
    ["contracting", await trip(t, "CONTRACTING", { contractingOwnerId: staffId })],
    ["ticketing", await trip(t, "TICKETING", { ticketingOwnerId: staffId })],
    ["helper", await trip(t, "HELPER", { collaboratorStaffIds: [staffId] })],
    ["cement", await trip(t, "CEMENT", { queryType: "Cement" })],
  ]);
  const whole = await trip(t, "LEADS");
  await lead(t, whole, staffId);
  const group = await trip(t, "LEADS-GROUP");
  await lead(t, group, staffId, await batch(t, group, "B01"));
  const both = await trip(t, "LEADS-AND-OWNS", { operationsOwnerId: staffId });
  await lead(t, both, staffId);
  return trips.set("leads", whole).set("leads a group", group).set("leads and owns", both);
}

const switchOn = (t: TestDb) =>
  t.run(async (ctx) => {
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "synthetic",
      activatedByName: "Synthetic",
      key: "global",
      reason: "Synthetic activation",
      revision: 1,
    });
    await Promise.all(
      SWITCHES.map((key) =>
        ctx.db.insert("operationalControlStates", {
          key,
          reason: "Synthetic switch",
          revision: 1,
          state: "enabled",
          updatedAt: NOW,
          updatedBy: "synthetic",
          updatedByName: "Synthetic",
        })
      )
    );
  });

async function compare(roles: StaffRoles, isOn: boolean) {
  const t = testDb();
  const { as, id } = await staff(t, "Me", roles);
  const trips = await tripsOf(t, id);
  if (isOn) {
    await switchOn(t);
  }
  const reader = tripReaderOf({ permissions: getPermissionsForRoles(roles), roles }, isOn);
  const rows: [string, { offered: boolean; taken: boolean }][] = [];
  for (const [hold, jobCardId] of trips) {
    // biome-ignore lint/performance/noAwaitInLoops: one trip after another on one database.
    const groups = await as
      .query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })
      .catch(() => null);
    const answer = await as
      .mutation(api.crm.tripPassports.startDrop, { clientDropId: hold, fileCount: 1, jobCardId })
      .then(
        () => "taken",
        (error: Error) => error.message
      );
    if (isOn) {
      expect(answer).not.toContain(SWITCHED_OFF);
    }
    const [group] = groups ?? [];
    if (group) {
      const taken = isOn ? answer === "taken" : answer.includes(SWITCHED_OFF);
      rows.push([hold, { offered: mayAddPassports(group, reader), taken }]);
    }
  }
  return new Map(rows);
}

test.each(PEOPLE.map((roles) => ({ name: roles.join(" and "), roles })))(
  "$name: the drop is offered where the server takes it",
  async ({ roles }) => {
    // One after the other: two databases in memory at once would answer for each other.
    const off = await compare(roles, false);
    const on = await compare(roles, true);
    for (const row of [...off.values(), ...on.values()]) {
      expect(row.offered).toBe(row.taken);
    }
    expect([...on.keys()]).toEqual([...off.keys()]);
  }
);

test("Operations who also lead trips: refused where they only lead, taken where they own", async () => {
  const rows = await compare(["Operations", "Tour Manager"], true);
  const offered = (hold: string) => rows.get(hold)?.offered;
  expect([offered("leads"), offered("leads a group")]).toEqual([false, false]);
  expect([offered("owner"), offered("helper"), offered("leads and owns")]).toEqual([
    true,
    true,
    true,
  ]);
});
