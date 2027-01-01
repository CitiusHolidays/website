import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { changedSinceCheck, visaWords } from "../lib/visaGuidance";
import { actor, harness, NOW, seed, tripAs } from "./appTrip.fixture";

// The visa part of a destination page, from the editor to the traveller. The words are made up and say
// nothing about a real country.

const VISA = {
  checkedOn: "2026-11-20",
  documents: ["Paper one", "Paper two"],
  forTravellersWith: "A Sampleland passport",
  howLong: "Three sample days",
  whereToApply: "https://visa.example.test/apply",
};
const PAGE = { intro: "", matches: [], sections: [], title: "Sampleland" };
const READ = {
  ...VISA,
  notice: "The embassy decides who gets a visa, and its rules can change.",
  writtenBy: "Citius visa desk",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = harness();
  const trip = await seed(t);
  const ops = actor(t, "ops-head");
  const { jobCardId, tripOf } = trip;
  /** Asha runs the trip, so it is in her Travel Account. Ravi only joined it in the app. */
  const grantId = await t.run(async (ctx) => {
    const job = await ctx.db.get("jobCards", jobCardId);
    if (!job?.proposalId) {
      throw new Error("The fixture's Job Card has no Proposal");
    }
    const queryId = await ctx.db.insert("queries", {
      clientName: "Synthetic Dealers Meet",
      contractingStatus: "Order Confirmed",
      createdAt: NOW,
      createdBy: "synthetic",
      destination: "Srinagar",
      paxCount: 2,
      queryCode: "Q-VISA-01",
      queryType: "MICE",
      salesStatus: "Order Confirmed",
      ticketingScope: "Domestic",
      travelStartDate: "2026-12-09",
      travelType: "Domestic Travel",
      updatedAt: NOW,
    });
    const confirmedOfferId = await ctx.db.insert("confirmedOffers", {
      airfarePerPax: 0,
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "synthetic",
      destination: "Srinagar",
      landCostPerPax: 0,
      profitPerPax: 0,
      proposalId: job.proposalId,
      queryId,
      sellingPricePerPax: 0,
      travelEndDate: "2026-12-12",
      travelStartDate: "2026-12-09",
      updatedAt: NOW,
      visaCostPerPax: 0,
    });
    await ctx.db.patch("queries", queryId, { confirmedOfferId });
    await ctx.db.patch("jobCards", jobCardId, { queryId });
    return await ctx.db.insert("customerJourneyEntitlements", {
      authUserId: "https://day-plans.test|asha",
      capabilities: ["view_confirmed_trip"],
      confirmedOfferId,
      createdAt: NOW,
      queryId,
      role: "organizer",
      source: "crm_operator_grant",
      updatedAt: NOW,
    });
  });
  const save = (
    visa: (typeof VISA & { checkedWords?: string }) | null | undefined,
    {
      guideId,
      revision = 0,
      title = PAGE.title,
    }: {
      guideId?: Id<"destinationGuides">;
      revision?: number;
      title?: string;
    } = {}
  ) =>
    ops.mutation(api.crm.destinationGuides.saveDraft, {
      content: { ...PAGE, title, visa },
      expectedRevision: revision,
      guideId,
    });
  const publish = (guideId: string, expectedRevision: number, shown = true) =>
    ops.mutation(api.crm.destinationGuides.publish, { expectedRevision, guideId, shown });
  const choose = (guideId: string | null) =>
    ops.mutation(api.crm.destinationGuides.setForTrip, { guideId, jobCardId, note: "" });
  const packets = async (key: "asha" | "ravi") =>
    (
      await actor(t, key).query(api.customerConfirmedTrips.getMyConfirmedTripPackets, {
        paginationOpts: { cursor: null, numItems: 20 },
      })
    ).page;
  const inAccount = async () => (await packets("asha"))[0]?.visa;
  const inApp = async (key: "asha" | "ravi" = "asha") =>
    (await tripAs(t, key, tripOf[key]))?.destinationInfo;
  return { ...trip, choose, grantId, inAccount, inApp, ops, packets, publish, save, t };
}

describe("the visa part of a destination page", () => {
  test("reaches the trip that names the page, in the Account and the app, without a name", async () => {
    const f = await setup();
    const { id, revision } = await f.save(VISA);
    await f.choose(id);
    expect([await f.inAccount(), await f.inApp()]).toEqual([undefined, undefined]);
    await f.publish(id, revision);
    expect(await f.inAccount()).toEqual({ ...READ, place: "Sampleland" });
    expect((await f.inApp())?.visa).toEqual(READ);
    // Installed apps draw the sections by their kind, so the new part is never one of them.
    expect((await f.inApp("ravi"))?.sections).toEqual([]);
    const all = JSON.stringify([await f.packets("asha"), await f.inApp()]);
    expect(all).not.toContain("Synthetic Ops Head");
    expect(all).not.toContain("checkedBy");
    expect(all).not.toContain("checkedWords");
  });

  test("a draft over a published page stays with staff until it is published", async () => {
    const f = await setup();
    const first = await f.save(VISA);
    await f.choose(first.id);
    const shown = await f.publish(first.id, first.revision);
    const change = { ...VISA, howLong: "Nine sample days" };
    const draft = await f.save(change, { guideId: first.id, revision: shown.revision });
    expect((await f.inAccount())?.howLong).toBe("Three sample days");
    expect((await f.inApp())?.visa?.howLong).toBe("Three sample days");
    const again = await f.publish(first.id, draft.revision);
    expect((await f.inAccount())?.howLong).toBe("Nine sample days");
    await f.publish(first.id, again.revision, false);
    expect([await f.inAccount(), await f.inApp()]).toEqual([undefined, undefined]);
    // Taken back, its words are still there to publish again.
    const kept = await f.ops.query(api.crm.destinationGuides.get, { guideId: first.id });
    expect(kept?.draft.visa).toMatchObject({ ...change, checkedBy: "Synthetic Ops Head" });
  });

  test("remembers for everybody that its words are not the checked ones, also once published", async () => {
    const f = await setup();
    const first = await f.save(VISA);
    const shown = await f.publish(first.id, first.revision);
    const reworded = { ...VISA, howLong: "Ninety sample days" };
    const draft = await f.save(reworded, { guideId: first.id, revision: shown.revision });
    /** The page as somebody else opens it, at the revision the last change gave it. */
    const readAt = async (revision: number) => {
      const other = actor(f.t, "ops-other");
      const page = await other.query(api.crm.destinationGuides.get, { guideId: first.id });
      expect(page?.revision).toBe(revision);
      return page;
    };
    const checkedWords = visaWords(VISA);
    expect((await readAt(draft.revision))?.draft.visa).toMatchObject({ ...reworded, checkedWords });
    const again = await f.publish(first.id, draft.revision);
    const published = await readAt(again.revision);
    expect(published?.draft.visa).toMatchObject({ checkedWords });
    expect(published?.published?.visa && changedSinceCheck(published.published.visa)).toBe(true);
    // Somebody puts in the same day again, for the words there are now.
    const checked = await f.save(
      { ...reworded, checkedWords: visaWords(reworded) },
      { guideId: first.id, revision: again.revision }
    );
    const settled = (await readAt(checked.revision))?.draft.visa;
    expect(settled && changedSinceCheck(settled)).toBe(false);
  });

  test("the old day put back leaves no difference and no new checker", async () => {
    const f = await setup();
    const first = await f.save(VISA);
    await f.choose(first.id);
    const shown = await f.publish(first.id, first.revision);
    const other = (visa: typeof VISA, expectedRevision: number) =>
      actor(f.t, "ops-other").mutation(api.crm.destinationGuides.saveDraft, {
        content: { ...PAGE, visa },
        expectedRevision,
        guideId: first.id,
      });
    const moved = await other({ ...VISA, checkedOn: "2026-11-25" }, shown.revision);
    const read = () => f.ops.query(api.crm.destinationGuides.get, { guideId: first.id });
    expect(await read()).toMatchObject({
      draft: { visa: { checkedBy: "Synthetic Other Ops" } },
      hasUnpublishedChanges: true,
    });
    const gone = await other({ ...VISA, checkedOn: "" }, moved.revision);
    await other(VISA, gone.revision);
    expect(await read()).toMatchObject({
      draft: { visa: { checkedBy: "Synthetic Ops Head" } },
      hasUnpublishedChanges: false,
    });
  });

  test("the heading names the published page, not its draft", async () => {
    const f = await setup();
    const first = await f.save(VISA);
    await f.choose(first.id);
    const shown = await f.publish(first.id, first.revision);
    await f.save(VISA, { guideId: first.id, revision: shown.revision, title: "Draftland" });
    expect((await f.inAccount())?.place).toBe("Sampleland");
  });

  test("is not published without the day it was checked", async () => {
    const f = await setup();
    const { id, revision } = await f.save({ ...VISA, checkedOn: "" });
    await expect(f.publish(id, revision)).rejects.toThrow("the day it was last checked");
    // Should such a page ever be stored as published, travellers still read no visa part.
    await f.choose(id);
    await f.t.run(async (ctx) => {
      const guide = await ctx.db.get("destinationGuides", id);
      await ctx.db.patch("destinationGuides", id, { published: guide?.draft, publishedAt: NOW });
    });
    expect(await f.inAccount()).toBeUndefined();
    expect(await f.inApp()).toMatchObject({ title: "Sampleland" });
    expect(await f.inApp()).not.toHaveProperty("visa");
  });

  test("is not published without the passport it is for, by any editor", async () => {
    const f = await setup();
    const { id, revision } = await f.save({ ...VISA, forTravellersWith: " " });
    await expect(f.publish(id, revision)).rejects.toThrow("Say which passport this is for");
    const page = await f.ops.query(api.crm.destinationGuides.get, { guideId: id });
    expect(page).toMatchObject({ published: null, revision });
    const filled = await f.save(VISA, { guideId: id, revision });
    await expect(f.publish(id, filled.revision)).resolves.toMatchObject({ id });
    // Taking a page back asks for nothing.
    const draft = await f.save(
      { ...VISA, forTravellersWith: "" },
      { guideId: id, revision: filled.revision + 1 }
    );
    await expect(f.publish(id, draft.revision, false)).resolves.toMatchObject({ id });
  });

  test("a page saved before this part keeps working, and an older editor does not take it away", async () => {
    const f = await setup();
    const old = await f.t.run((ctx) =>
      ctx.db.insert("destinationGuides", {
        createdAt: NOW,
        createdBy: "synthetic",
        draft: { ...PAGE, intro: "Old words" },
        published: { ...PAGE, intro: "Old words" },
        publishedAt: NOW,
        revision: 1,
        updatedAt: NOW,
        updatedByName: "Synthetic",
      })
    );
    await f.choose(old);
    expect(await f.inApp()).toMatchObject({ intro: "Old words" });
    expect(await f.inApp()).not.toHaveProperty("visa");
    expect(await f.inAccount()).toBeUndefined();
    const withVisa = await f.save(VISA, { guideId: old, revision: 1 });
    // The editor of a tab opened before the release sends no visa part at all.
    const after = await f.save(undefined, { guideId: old, revision: withVisa.revision });
    const read = () => f.ops.query(api.crm.destinationGuides.get, { guideId: old });
    expect((await read())?.draft.visa).toMatchObject(VISA);
    // Emptied on purpose, it goes.
    await f.save(null, { guideId: old, revision: after.revision });
    expect((await read())?.draft).not.toHaveProperty("visa");
  });

  test("is shown from the page staff chose, never from one that only fits the trip's words", async () => {
    const f = await setup();
    const chosen = await f.save(VISA);
    await f.publish(chosen.id, chosen.revision);
    const fits = await f.save({ ...VISA, howLong: "Other" }, { title: "Srinagar" });
    await f.publish(fits.id, fits.revision);
    expect([await f.inAccount(), await f.inApp()]).toEqual([undefined, undefined]);
    await f.choose(chosen.id);
    expect((await f.inAccount())?.place).toBe("Sampleland");
    await f.choose(null);
    expect(await f.inAccount()).toBeUndefined();
  });

  test("opens no trip to anybody: a grant taken back closes it, and others see nothing", async () => {
    const f = await setup();
    const { id, revision } = await f.save(VISA);
    await f.publish(id, revision);
    await f.choose(id);
    expect(await f.packets("ravi")).toEqual([]);
    expect(await tripAs(f.t, "ravi", f.tripOf.asha)).toBeNull();
    await f.t.run((ctx) =>
      ctx.db.patch("customerJourneyEntitlements", f.grantId, { revokedAt: NOW })
    );
    expect(await f.packets("asha")).toEqual([]);
  });

  test("is written by those who edit destination pages, and by nobody else", async () => {
    const f = await setup();
    const content = { ...PAGE, visa: VISA };
    const save = (key: "asha" | "ops-other" | "sales" | "tm", title: string) =>
      actor(f.t, key).mutation(api.crm.destinationGuides.saveDraft, {
        content: { ...content, title },
        expectedRevision: 0,
      });
    await expect(save("ops-other", "One")).resolves.toMatchObject({ revision: 1 });
    for (const key of ["sales", "tm", "asha"] as const) {
      await expect(save(key, key)).rejects.toThrow();
    }
  });

  test("tells Operations what a trip's travellers read, and only on a trip that is theirs", async () => {
    const f = await setup();
    const { jobCardId } = f;
    const read = (key: "ops-head" | "ops-other" | "sales") =>
      actor(f.t, key).query(api.crm.destinationGuides.visaForTrip, { jobCardId });
    const { id, revision } = await f.save(VISA);
    await f.choose(id);
    expect(await read("ops-head")).toBeNull();
    await f.publish(id, revision);
    expect(await read("ops-head")).toEqual({
      checkedOn: VISA.checkedOn,
      guideId: id,
      title: "Sampleland",
    });
    await expect(read("ops-other")).rejects.toThrow("not assigned to you");
    await expect(read("sales")).rejects.toThrow();
  });
});
