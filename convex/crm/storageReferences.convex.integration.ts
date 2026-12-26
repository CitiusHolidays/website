import { expect, test } from "vitest";
import { internal } from "../_generated/api";
import { harness, NOW, seed } from "./appTrip.fixture";

test("a trip photo's file is in use until the photo is gone", async () => {
  const t = harness();
  const { jobCardId } = await seed(t);
  const { photoId, storageId } = await t.run(async (ctx) => {
    const stored = await ctx.storage.store(new Blob(["synthetic"]));
    const photo = await ctx.db.insert("tripPhotos", {
      createdAt: NOW,
      createdBy: "synthetic",
      focus: { x: 0.5, y: 0.5 },
      height: 900,
      jobCardId,
      placeholder: "",
      publicId: "synthetic-photo",
      storageId: stored,
      updatedAt: NOW,
      width: 1600,
    });
    return { photoId: photo, storageId: stored };
  });
  const remove = () =>
    t.mutation(internal.crm.storageReferences.deleteIfUnreferenced, { storageId });
  expect(await remove()).toEqual({ deleted: false });
  await t.run((ctx) => ctx.db.delete("tripPhotos", photoId));
  expect(await remove()).toEqual({ deleted: true });
});
