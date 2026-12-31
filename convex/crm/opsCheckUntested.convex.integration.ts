import { afterEach, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  endHarness,
  passportPage,
  person,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";

/** Independent review: fixes whose own tests stay green without them. */

afterEach(endHarness);

const actions = internal.crm.tripPassportActions;

test("a new travel batch with a wrong year waits 14 days as well", async () => {
  const h = await tripHarness();
  const jobCardId = await h.jobCard({ travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" });
  const { id } = await h.as("ops-head").mutation(api.crm.jobCards.createTravelBatch, {
    jobCardId: String(jobCardId),
    travelEndDate: "2026-02-12",
    travelStartDate: "2026-02-01",
  });
  expect(await h.t.run((ctx) => ctx.db.get("travelBatches", id))).toMatchObject({
    tripEndMovedAt: expect.any(Number),
  });
});

test("a folder with nothing but a file somebody binned goes", async () => {
  const h = await tripHarness();
  const jobCardId = await h.jobCard();
  await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId });
  await h.settle();
  const [folder] = h.drive.folders();
  h.drive.addFile(folder.id, { id: "binned", isOurs: true, mimeType: "image/jpeg", name: "x" });
  await h.drive.fetch("https://www.googleapis.com/drive/v3/files/binned", {
    body: JSON.stringify({ trashed: true }),
    headers: { Authorization: "Bearer fake-access-token" },
    method: "PATCH",
  });
  await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId });
  await h.settle();
  await h.t.action(actions.cleanDrive, {});
  expect(h.drive.folders()).toEqual([]);
});

test("a file in the folder replaced before the CRM fetched it is read once, as it is now", async () => {
  const h = await tripHarness();
  const jobCardId = await h.jobCard();
  await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId });
  await h.settle();
  const [folder] = h.drive.folders();
  const page = (index: number) => ({
    bytes: passportBytes(passportPage(person(index))),
    ocrText: passportPage(person(index)),
  });
  h.drive.addFile(folder.id, { ...page(1), id: "put", mimeType: "image/jpeg", name: "x" });
  const row = await h.t.run((ctx) => ctx.db.query("tripPassportFolders").first());
  if (!row) {
    throw new Error("The trip has no folder");
  }
  const listing = (checksum: string) =>
    h.t.mutation(internal.crm.tripPassportFolders.recordListing, {
      files: [{ checksum, id: "put", mimeType: "image/jpeg", size: 256 }],
      id: row._id,
    });
  await listing("before");
  h.drive.updateFile("put", page(2));
  await listing("after");
  expect(await h.all("tripPassportFiles")).toHaveLength(1);
  await h.settle();
  vi.setSystemTime(Date.now() + 60_000);
  expect((await h.all("travellers")).map(({ surname }) => surname)).toEqual([person(2).surname]);
});
