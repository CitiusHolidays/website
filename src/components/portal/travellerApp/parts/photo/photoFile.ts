import type { Size } from "./photoCrop";

/** The server's own limits (convex/crm/tripPhotoActions.ts), said before a file is sent. */
const MAX_BYTES = 4_500_000;
const MAX_PIXELS = 50_000_000;
const MAX_SIDE = 2600;
const MIN: Size = { height: 1000, width: 750 };

export const PHOTO_TYPES = "image/jpeg,image/png,image/webp";
export const PHOTO_RULES = "JPG, PNG or WebP under 4.5 MB, at least 750 wide and 1,000 tall.";
const USE = "Use a JPG, PNG or WebP.";

const count = (value: number) => value.toLocaleString("en-IN");
const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** What the file is by its first bytes: a name can say anything. */
function typeProblem(bytes: Uint8Array) {
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG";
  if (isJpeg || isPng) {
    return null;
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") {
    const moves = ascii(bytes, 12, 16) === "VP8X" && Math.floor(bytes[20] / 2) % 2 === 1;
    return moves ? "This picture moves. Use a still photo." : null;
  }
  const isHeic = ascii(bytes, 4, 8) === "ftyp";
  return isHeic
    ? "This is an iPhone photo (HEIC). Save it as a JPG first, then choose it again."
    : `This file is not a photo we can use. ${USE}`;
}

function sizeProblem({ height, width }: Size) {
  if (width * height > MAX_PIXELS) {
    return `This photo is ${count(width)} by ${count(height)}, which is too large. Make it smaller, then choose it again.`;
  }
  if (width < MIN.width || height < MIN.height) {
    return `This photo is ${count(width)} by ${count(height)}. Use one at least ${count(MIN.width)} wide and ${count(MIN.height)} tall, so it stays sharp on a phone.`;
  }
  // The server makes a large photo smaller; a long, narrow one is then too small.
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return Math.round(width * scale) < MIN.width || Math.round(height * scale) < MIN.height
    ? `This photo is ${count(width)} by ${count(height)}, too long and narrow to stay sharp on a phone. Use one closer to a normal photo's shape.`
    : null;
}

/** Why the server would refuse this file, in words for the person who chose it; null when it is fine. */
export async function photoProblem(file: Blob): Promise<string | null> {
  if (file.size === 0) {
    return "This file is empty. Choose another photo.";
  }
  const wrongType = typeProblem(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
  if (wrongType) {
    return wrongType;
  }
  if (file.size > MAX_BYTES) {
    return `This photo is ${(file.size / 1_000_000).toFixed(1)} MB. Choose one under 4.5 MB.`;
  }
  try {
    const picture = await createImageBitmap(file);
    const size = { height: picture.height, width: picture.width };
    picture.close();
    return sizeProblem(size);
  } catch {
    return `This photo could not be read. ${USE}`;
  }
}
