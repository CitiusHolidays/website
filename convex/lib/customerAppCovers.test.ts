import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import sharp from "sharp";
import { destinationCover } from "./customerAppCovers";

const BLURHASH = /^[0-9A-Za-z#$%*+,\-.:;=?@[\]^_{|}~]{6,}$/;

describe("customer app destination covers", () => {
  test("matches a destination by a whole word, whatever the punctuation", () => {
    expect(destinationCover("Bali")?.path).toBe("/images/event-photo-booth/bali.webp");
    expect(destinationCover("Kailash Mansarovar Yatra 2026")?.path).toBe(
      "/gallery/spiritual/golden-kailash.webp"
    );
    expect(destinationCover("Amalfi Coast & Santorini")?.path).toBe(
      "/gallery/account/amalfi-santorini/positano.webp"
    );
    expect(destinationCover("Kuala-Lumpur, Malaysia")?.path).toBe(
      "/images/destinations/kuala-lumpur.webp"
    );
  });

  test("returns null rather than a near miss", () => {
    expect(destinationCover("Jaipur")).toBeNull();
    expect(destinationCover("Goalpara")).toBeNull();
    // Sources too small for a sharp portrait crop are left to the app's own cover.
    expect(destinationCover("Goa")).toBeNull();
    expect(destinationCover("")).toBeNull();
    expect(destinationCover(null)).toBeNull();
  });

  test("every cover is a file the website serves, at its own size, with the point to keep", async () => {
    const root = join(import.meta.dir, "../../public");
    const destinations = [
      "bali",
      "dubai",
      "paris",
      "varanasi",
      "ayodhya",
      "kedarnath",
      "kailash",
      "nepal",
      "amalfi",
      "santorini",
      "japan",
      "kashmir",
      "malaysia",
      "phuket",
      "shillong",
      "sri lanka",
      "bengaluru",
    ];
    const covers = destinations.map((destination) => destinationCover(destination));
    expect(new Set(covers.map((cover) => cover?.path)).size).toBe(17);
    await Promise.all(
      covers.map(async (cover) => {
        const { height, width } = await sharp(join(root, cover?.path ?? "")).metadata();
        expect(cover).toEqual({
          focus: { x: expect.any(Number), y: expect.any(Number) },
          height,
          path: expect.any(String),
          placeholder: expect.stringMatching(BLURHASH),
          width,
        });
        for (const share of [cover?.focus?.x, cover?.focus?.y]) {
          expect(share).toBeGreaterThan(0);
          expect(share).toBeLessThan(1);
        }
      })
    );
  });

  test("carries the owner's approved point, so Santorini keeps its dome and not the photo's middle", () => {
    expect(destinationCover("Santorini")).toMatchObject({
      focus: { x: 0.655, y: 0.48 },
      height: 992,
      width: 1586,
    });
    expect(destinationCover("Kashmir")?.focus).toEqual({ x: 0.56, y: 0.77 });
  });
});
