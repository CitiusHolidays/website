import { fromAny } from "@total-typescript/shoehorn";
import { ConvexError } from "convex/values";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { type Actor, actor, harness, NOW, seed } from "./appTrip.fixture";
import { upload as uploadAction } from "./tripPhotoActions";

// The picture itself, with real files made here. Who may change it and where it shows are in
// tripPhotos.convex.integration.ts.

const RED = { b: 0, g: 0, r: 220 };
const BLUE = { b: 220, g: 0, r: 0 };
const NOT_A_PHOTO = "could not be read as a photo";

interface Handler {
  _handler: (ctx: ActionCtx, args: { bytes: ArrayBuffer }) => Promise<{ path: string }>;
}

/** Red on the left half, blue on the right. */
function halves(width: number, height: number) {
  return sharp({ create: { background: BLUE, channels: 3, height, width } }).composite([
    {
      input: { create: { background: RED, channels: 3, height, width: Math.round(width / 2) } },
      left: 0,
      top: 0,
    },
  ]);
}

async function setup() {
  const t = harness();
  const ids = await seed(t);
  const upload = async (
    picture: Uint8Array,
    { as = "ops-head", travelBatchId }: { as?: Actor; travelBatchId?: Id<"travelBatches"> } = {}
  ) =>
    await actor(t, as).action(api.crm.tripPhotoActions.upload, {
      bytes: Uint8Array.from(picture).buffer,
      jobCardId: ids.jobCardId,
      travelBatchId,
    });
  const stored = () =>
    t.run(async (ctx) => {
      const files = await ctx.db.system.query("_storage").collect();
      const blobs = await Promise.all(files.map((file) => ctx.storage.get(file._id)));
      return {
        files: await Promise.all(blobs.map(async (blob) => await blob?.arrayBuffer())),
        photos: await ctx.db.query("tripPhotos").collect(),
      };
    });
  return { ...ids, stored, t, upload };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a photo staff upload", () => {
  test("Is turned upright and keeps no camera data or location", async () => {
    const f = await setup();
    // A phone held upright: the sensor's picture lies on its side, and EXIF says how to turn it.
    const taken = await halves(1600, 1200)
      .withMetadata({ orientation: 6 })
      .withExifMerge({
        IFD0: { Make: "Synthetic camera" },
        IFD3: { GPSLatitude: "34/1 5/1 0/1", GPSLatitudeRef: "N" },
      })
      .jpeg({ quality: 95 })
      .toBuffer();
    const before = await sharp(taken).metadata();
    expect(before).toMatchObject({ height: 1200, orientation: 6, width: 1600 });
    expect(before.exif?.toString("latin1")).toContain("Synthetic camera");

    const result = await f.upload(taken);
    expect(result).toMatchObject({ focus: { x: 0.5, y: 0.5 }, height: 1600, width: 1200 });
    expect(result.placeholder).toHaveLength(36);

    const { files, photos } = await f.stored();
    expect(photos).toMatchObject([{ height: 1600, width: 1200 }]);
    expect(result.path).toBe(`/trip-photo/${photos[0].publicId}.webp`);
    expect(files).toHaveLength(1);
    const bytes = Buffer.from(files[0] ?? new ArrayBuffer(0));
    const after = await sharp(bytes).metadata();
    expect(after).toMatchObject({ format: "webp", height: 1600, width: 1200 });
    expect([after.exif, after.xmp, after.iptc, after.orientation]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(bytes.toString("latin1")).not.toContain("Synthetic camera");
    // The left of the sensor's picture is the top of the upright one.
    const { data } = await sharp(bytes)
      .resize(1, 2, { fit: "fill", kernel: "nearest" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const [topRed, , topBlue, bottomRed, , bottomBlue] = data;
    expect(topRed).toBeGreaterThan(topBlue + 100);
    expect(bottomBlue).toBeGreaterThan(bottomRed + 100);
  });

  test("From a 12 megapixel phone is made smaller and fits the limits", async () => {
    const f = await setup();
    // Making noise is slow, so one sixteenth of the picture is made and repeated to fill it.
    const { data, info } = await sharp({
      create: {
        background: RED,
        channels: 3,
        height: 756,
        noise: { mean: 128, sigma: 12, type: "gaussian" },
        width: 1008,
      },
    })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const taken = await sharp(data, { raw: info })
      .extend({ bottom: 2268, extendWith: "repeat", right: 3024 })
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 80 })
      .toBuffer();
    expect(await sharp(taken).metadata()).toMatchObject({
      height: 3024,
      orientation: 6,
      width: 4032,
    });
    expect(taken.byteLength).toBeGreaterThan(1_500_000);
    expect(taken.byteLength).toBeLessThan(4_500_000);
    expect(await f.upload(taken)).toMatchObject({ height: 2600, width: 1950 });
    const { files } = await f.stored();
    expect(files[0]?.byteLength).toBeLessThan(taken.byteLength);
  });

  test("Is refused when it is too small, with its size as it is seen", async () => {
    const f = await setup();
    const onItsSide = await halves(900, 700).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    await expect(f.upload(onItsSide)).rejects.toThrow("This photo is 700 by 900.");
    await expect(f.upload(await halves(3000, 999).png().toBuffer())).rejects.toThrow(
      "This photo is 2600 by 866."
    );
    const justEnough = await halves(750, 1000).png().toBuffer();
    expect(await f.upload(justEnough)).toMatchObject({ height: 1000, width: 750 });
  });

  test("Is refused when it is not one still photo, and the photo before it stays", async () => {
    const f = await setup();
    await f.upload(await halves(800, 1000).webp().toBuffer());
    const frames = await Promise.all(
      [RED, BLUE].map((background) =>
        sharp({ create: { background, channels: 3, height: 1000, width: 800 } })
          .png()
          .toBuffer()
      )
    );
    const animated = sharp(frames, { join: { animated: true } });
    const whole = await halves(800, 1000).jpeg().toBuffer();
    const refused = {
      "an animated GIF": await animated.clone().gif().toBuffer(),
      "an animated WebP": await animated.clone().webp().toBuffer(),
      "an SVG": Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="800" height="1000"/></svg>'
      ),
      "half a photo": whole.subarray(0, whole.byteLength / 2),
      PDF: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"),
      words: Buffer.from("not a photo"),
    };
    for (const [name, file] of Object.entries(refused)) {
      await expect(f.upload(file), name).rejects.toThrow(NOT_A_PHOTO);
    }
    await expect(f.upload(new Uint8Array())).rejects.toThrow("under 4.5 MB");
    await expect(f.upload(new Uint8Array(4_500_001))).rejects.toThrow("under 4.5 MB");
    const { files, photos } = await f.stored();
    expect([files.length, photos.length]).toEqual([1, 1]);
  });

  test("Leaves no file behind when it cannot be saved", async () => {
    const files = new Map<string, Blob>();
    const store = vi.fn((file: Blob) => {
      files.set("new-file", file);
      return Promise.resolve("new-file");
    });
    // Someone removes the Travel Batch while the picture is being read, so the save is refused.
    const ctx = fromAny<ActionCtx, unknown>({
      runMutation: vi
        .fn()
        .mockRejectedValue(new ConvexError("Choose a Travel Batch of this Job Card")),
      runQuery: vi.fn().mockResolvedValue(null),
      storage: { delete: (id: string) => Promise.resolve(files.delete(id)), store },
    });
    const picture = await halves(800, 1000).jpeg().toBuffer();
    await expect(
      // SAFETY: The registered action keeps its handler here; only the server around it is a stand-in.
      fromAny<Handler, unknown>(uploadAction)._handler(ctx, {
        bytes: Uint8Array.from(picture).buffer,
      })
    ).rejects.toThrow("Choose a Travel Batch of this Job Card");
    expect(store).toHaveBeenCalledOnce();
    expect(files.size).toBe(0);
  });

  test("Is not even read for someone who may not change it", async () => {
    const f = await setup();
    await Promise.all(
      (["tm", "sales", "ops-other", "asha"] as const).map((as) =>
        // Whoever may upload is told that this is no photo.
        expect(f.upload(Buffer.from("words"), { as }), as).rejects.toThrow(
          /FORBIDDEN|not assigned to you/
        )
      )
    );
    expect(await f.stored()).toEqual({ files: [], photos: [] });
  });
});
