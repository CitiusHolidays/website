import { afterEach, expect, test, vi } from "vitest";
import {
  endHarness,
  passportPage,
  person,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";

/** Independent review: a wrong date or batch that nobody notices within 14 days. */

afterEach(endHarness);

const DAY = 24 * 60 * 60 * 1000;

async function night(h: TripHarness, at: number) {
  vi.setSystemTime(at);
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
}
const left = async (h: TripHarness) => ({
  files: (await h.all("tripPassportFiles")).length,
  passports: (await h.all("passportDetails")).length,
});

test("passports dropped today on a trip whose year was typed wrong a month ago outlive the night", async () => {
  const h = await tripHarness();
  const jobCardId = await h.jobCard();
  await h.as("ops-head").mutation(api.crm.jobCards.update, {
    jobCardId,
    travelEndDate: "2026-02-12",
    travelStartDate: "2026-02-01",
  });
  vi.setSystemTime(Date.now() + 30 * DAY);
  await h.drop(jobCardId, [passportPage(person(1)), passportPage(person(2))]);
  const before = await left(h);
  expect(before).toEqual({ files: 2, passports: 2 });
  await night(h, Date.now() + DAY / 2);
  expect(await left(h)).toEqual(before);
});

test("a guest put into a batch that ended long ago keeps the passport for a while", async () => {
  const h = await tripHarness();
  const jobCardId = await h.jobCard();
  await h.drop(jobCardId, [passportPage(person(1))]);
  const { id } = await h
    .as("ops-head")
    .mutation(api.crm.jobCards.createTravelBatch, { jobCardId: String(jobCardId) });
  await h.t.run((ctx) =>
    ctx.db.patch("travelBatches", id, {
      travelEndDate: "2026-02-12",
      travelStartDate: "2026-02-01",
      tripEndMovedAt: undefined,
    })
  );
  const [guest] = await h.all("travellers");
  await h.as("ops-head").mutation(api.crm.travellers.update, {
    travelBatchId: String(id),
    travellerId: guest._id,
  });
  expect((await h.all("travellers"))[0].travelBatchId).toBe(id);
  await night(h, Date.now() + DAY / 2);
  expect((await left(h)).passports).toBe(1);
});
