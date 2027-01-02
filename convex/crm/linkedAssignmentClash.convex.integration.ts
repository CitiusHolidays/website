import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { NOW, staff, testDb, trip } from "./operations.fixture";

// Made-up people only. Two heads use "Link an existing assignment" (ProfileAssignments.tsx) on the
// same assignment, which each of them saw without a manager.
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});
const NOBODY = { externalProfileId: "", staffId: "" };

async function desk() {
  const t = testDb();
  const [asha, bina, jobCardId] = await Promise.all([
    staff(t, "Asha", ["Operations Head"]),
    staff(t, "Bina", ["Operations Head"]),
    trip(t, "JC-1", { confirmedPax: 3 }),
  ]);
  const profile = async (name: string, email: string, phone: string) =>
    (
      await asha.as.mutation(api.crm.externalTourManagerProfiles.create, {
        destinations: [],
        email,
        name,
        phone,
      })
    ).id;
  const [omar, farah, { id: tourManagerId }] = await Promise.all([
    profile("Omar Ali", "omar@example.test", "+919800000001"),
    profile("Farah Khan", "farah@example.test", "+919800000002"),
    asha.as.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Old Name" }),
  ]);
  return {
    asha,
    bina,
    farah,
    /** What the form of this person sends, after the words that they were told. */
    link: (who: typeof asha, externalProfileId: string, seen: Record<string, string> = NOBODY) =>
      who.as.mutation(api.crm.ops.updateTourManager, {
        answersClash: true,
        externalProfileId,
        seen,
        tourManagerId,
      }),
    omar,
    row: () => t.run(({ db }) => db.get("tourManagerAssignments", tourManagerId)),
    t,
    tourManagerId,
  };
}

test("the second of two who link one assignment is told who has it, and may then take it", async () => {
  const { asha, bina, farah, link, omar, row } = await desk();
  await link(bina, omar);
  const told = await link(asha, farah);
  expect(told).toMatchObject({
    changedMeanwhile: {
      message: expect.stringContaining("“Tour Manager” is now Omar Ali"),
      now: { externalProfileId: omar },
    },
  });
  expect((await row())?.name).toBe("Omar Ali");
  await link(asha, farah, { ...NOBODY, externalProfileId: omar });
  expect((await row())?.name).toBe("Farah Khan");
});

test("a member of staff who was put on it meanwhile is not taken off in silence", async () => {
  const { asha, bina, farah, link, row, t, tourManagerId } = await desk();
  const guide = await staff(t, "Gita", ["Tour Manager"]);
  const { staffId } = await guide.as.query(api.crm.staff.getMyPortalAccess, {});
  await bina.as.mutation(api.crm.ops.updateTourManager, { staffId, tourManagerId });
  expect(await link(asha, farah)).toHaveProperty("changedMeanwhile.now.staffId", staffId);
  expect((await row())?.staffId).toBe(staffId);
});

test("two who link the same manager want the same, and nobody is told", async () => {
  const { asha, bina, link, omar, tourManagerId } = await desk();
  await link(bina, omar);
  expect(await link(asha, omar)).toEqual({ id: tourManagerId });
});
