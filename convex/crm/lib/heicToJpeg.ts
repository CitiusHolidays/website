/// <reference path="./heicDecode.d.ts" />
"use node";

import heicDecode from "heic-decode";
import sharp from "sharp";

/** A 24-megapixel iPhone photo passes; four bytes a pixel, twice, has to fit in the action. */
const MAX_PIXELS = 30_000_000;
const JPEG_QUALITY = 92;

/**
 * An iPhone photo (HEIC) as a JPEG, upright, without its camera data and location. It happens on the
 * server, in the Convex Node action, because Drive's reader, the check window and the tour managers'
 * app cannot open HEIC. Throws when the photo cannot be read or is too large to open.
 */
export async function heicToJpeg(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const images = await heicDecode.all({ buffer: bytes });
  try {
    const [first] = images;
    if (!first || first.width * first.height > MAX_PIXELS) {
      throw new Error("Unsupported HEIC photo");
    }
    const { data, height, width } = await first.decode();
    const jpeg = await sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
      raw: { channels: 4, height, width },
    })
      .flatten({ background: "#fff" })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
    return new Uint8Array(jpeg);
  } finally {
    images.dispose();
  }
}
