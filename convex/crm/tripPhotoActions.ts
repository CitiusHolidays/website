"use node";
import { randomBytes } from "node:crypto";
import { ConvexError, v } from "convex/values";
import sharp, { type OutputInfo } from "sharp";
import { internal } from "../_generated/api";
import { action } from "../_generated/server";
import { blurHash } from "../lib/blurHash";
import { photoOwnerArgs, photoResultValidator } from "./tripPhotoContracts";

const MAX_UPLOAD_BYTES = 4_500_000;
const MAX_PIXELS = 50_000_000;
// A cover fills a phone's height at 3x; smaller than this looks soft.
const MIN_HEIGHT = 1000;
const MIN_WIDTH = 750;
const MAX_SIDE = 2600;

/**
 * Checks a photo, turns it upright, drops its camera data and location, and makes it the photo of
 * a Job Card, one of its Travel Batches or a destination page, in place of the one before.
 */
export const upload = action({
  args: { ...photoOwnerArgs, bytes: v.bytes() },
  handler: async (ctx, { bytes, ...owner }) => {
    await ctx.runQuery(internal.crm.tripPhotos.assertCanChange, owner);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new ConvexError("Choose a photo under 4.5 MB");
    }
    let photo: { data: Buffer; info: OutputInfo };
    let placeholder: string;
    try {
      const image = sharp(Buffer.from(bytes), { failOn: "error", limitInputPixels: MAX_PIXELS });
      const { format, pages } = await image.metadata();
      if (!["jpeg", "png", "webp"].includes(format ?? "") || (pages ?? 1) > 1) {
        throw new Error("Unsupported photo");
      }
      photo = await image
        .rotate()
        .resize({ fit: "inside", height: MAX_SIDE, width: MAX_SIDE, withoutEnlargement: true })
        .flatten({ background: "#fff" })
        .webp({ quality: 82 })
        .toBuffer({ resolveWithObject: true });
      const small = await sharp(photo.data)
        .resize(48, 64, { fit: "cover" })
        .removeAlpha()
        .toColourspace("srgb")
        .raw()
        .toBuffer({ resolveWithObject: true });
      placeholder = blurHash(small.data, small.info.width, small.info.height);
    } catch {
      // biome-ignore lint/style/useErrorCause: image parser details must not leak through the public action.
      throw new ConvexError("This file could not be read as a photo. Use a JPG, PNG or WebP");
    }
    const { height, width } = photo.info;
    if (height < MIN_HEIGHT || width < MIN_WIDTH) {
      throw new ConvexError(
        `This photo is ${width} by ${height}. Use one at least ${MIN_WIDTH} wide and ${MIN_HEIGHT} tall, so it stays sharp on a phone`
      );
    }
    const storageId = await ctx.storage.store(
      new Blob([Uint8Array.from(photo.data)], { type: "image/webp" })
    );
    try {
      const saved: { focus: { x: number; y: number }; path: string } = await ctx.runMutation(
        internal.crm.tripPhotos.replace,
        {
          ...owner,
          height,
          placeholder,
          publicId: randomBytes(16).toString("hex"),
          storageId,
          width,
        }
      );
      return { ...saved, height, placeholder, width };
    } catch (error) {
      await ctx.storage.delete(storageId);
      throw error;
    }
  },
  returns: photoResultValidator,
});
