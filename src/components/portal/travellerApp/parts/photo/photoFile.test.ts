import { afterEach, describe, expect, test } from "bun:test";
import { photoProblem } from "./photoFile";

const real = globalThis.createImageBitmap;
afterEach(() => {
  globalThis.createImageBitmap = real;
});

/** What the browser reads from the file: a picture of this size, or nothing it can draw. */
function reads(size: { height: number; width: number } | null) {
  Object.assign(globalThis, {
    createImageBitmap: () =>
      size
        ? Promise.resolve({ ...size, close: () => undefined })
        : Promise.reject(new Error("broken")),
  });
}

const letters = (text: string) => [...text].map((letter) => letter.charCodeAt(0));
const file = (start: number[], bytes = 64) => {
  const content = new Uint8Array(bytes);
  content.set(start);
  return new Blob([content]);
};
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, ...letters("PNG")];
const webp = (flags: number) => [
  ...letters("RIFF"),
  0,
  0,
  0,
  0,
  ...letters("WEBPVP8X"),
  0,
  0,
  0,
  0,
  flags,
];

describe("A chosen file", () => {
  test.each([
    ["JPG", JPEG],
    ["PNG", PNG],
    ["still WebP", webp(0)],
  ])("%s of a good size passes", async (_name, start) => {
    reads({ height: 1000, width: 750 });
    expect(await photoProblem(file(start))).toBeNull();
  });

  test.each([
    ["an iPhone photo", file([0, 0, 0, 24, ...letters("ftypheic")]), "iPhone photo"],
    ["a PDF named .jpg", file(letters("%PDF-1.7")), "not a photo we can use"],
    ["a moving WebP", file(webp(2)), "moves"],
    ["an empty file", new Blob([]), "empty"],
    ["one byte over the limit", file(JPEG, 4_500_001), "4.5 MB. Choose one under 4.5 MB"],
  ])("%s is refused without reading the picture", async (_name, chosen, words) => {
    reads(null);
    expect(await photoProblem(chosen)).toContain(words);
  });

  test("The heaviest file the server takes passes", async () => {
    reads({ height: 1000, width: 750 });
    expect(await photoProblem(file(JPEG, 4_500_000))).toBeNull();
  });

  test.each([
    ["too narrow", { height: 1400, width: 749 }, "749 by 1,400. Use one at least 750 wide"],
    ["too short", { height: 999, width: 2000 }, "at least 750 wide and 1,000 tall"],
    ["too short once the server has shrunk it", { height: 1000, width: 4000 }, "long and narrow"],
    ["too narrow once the server has shrunk it", { height: 4000, width: 1000 }, "long and narrow"],
    ["more than the server can open", { height: 8000, width: 8000 }, "too large"],
  ])("%s is refused with its own size", async (_name, size, words) => {
    reads(size);
    expect(await photoProblem(file(JPEG))).toContain(words);
  });

  test("A file that only starts like a photo is refused", async () => {
    reads(null);
    expect(await photoProblem(file(JPEG))).toContain("could not be read");
  });
});
