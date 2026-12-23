import { expect, test } from "bun:test";
import sharp from "sharp";
import { blurHash } from "./blurHash";
import { destinationCover } from "./customerAppCovers";

const DIGITS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";
const averageColor = (hash: string) => {
  const value = Array.from(hash.slice(2, 6)).reduce(
    (sum, digit) => sum * 83 + DIGITS.indexOf(digit),
    0
  );
  return [Math.floor(value / 65_536), Math.floor(value / 256) % 256, value % 256];
};

test("A plain colour has no detail, only its own colour", () => {
  const red = Uint8Array.from({ length: 8 * 8 * 3 }, (_, index) => (index % 3 === 0 ? 255 : 0));
  const hash = blurHash(red, 8, 8);
  expect(hash).toHaveLength(36);
  expect(averageColor(hash)).toEqual([255, 0, 0]);
});

test("A real photo gives the hash the website's covers were made with, but for the crop", async () => {
  const { data, info } = await sharp("public/images/destinations/phuket.webp")
    .resize(48, 64, { fit: "cover" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ours = averageColor(blurHash(data, info.width, info.height));
  const theirs = averageColor(destinationCover("Phuket")?.placeholder ?? "");
  for (const [index, channel] of ours.entries()) {
    expect(Math.abs(channel - theirs[index])).toBeLessThanOrEqual(3);
  }
});
