import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { SOCIAL_CARDS, socialCardPath, socialMetadata } from "./socialCards";

const root = join(import.meta.dir, "../..");

describe("social cards", () => {
  it("has a 1200×630 JPEG in public/social for every card, and no strays", async () => {
    const sizes = await Promise.all(
      Object.keys(SOCIAL_CARDS).map(async (key) => {
        const file = join(root, "public", socialCardPath(key));
        expect(existsSync(file)).toBe(true);
        const { format, height, width } = await sharp(file).metadata();
        return { format, height, key, width };
      })
    );
    for (const { key, ...size } of sizes) {
      expect({ key, ...size }).toEqual({ format: "jpeg", height: 630, key, width: 1200 });
    }
    const cards = new Set(Object.keys(SOCIAL_CARDS).map((key) => `${key}.jpg`));
    expect(readdirSync(join(root, "public/social")).filter((name) => !cards.has(name))).toEqual([]);
  });

  it("names every source photo that exists", () => {
    for (const card of Object.values(SOCIAL_CARDS)) {
      for (const photo of card.photos ?? [card.photo]) {
        expect(existsSync(join(root, photo))).toBe(true);
      }
    }
  });

  it("gives a page its own preview title, text, address and card", () => {
    const metadata = socialMetadata("mice", {
      description: "Brief.",
      path: "/mice",
      title: "MICE",
    });
    expect(metadata.openGraph).toMatchObject({
      description: "Brief.",
      images: [{ height: 630, url: "/social/mice.jpg", width: 1200 }],
      siteName: "Citius Holidays",
      title: "MICE | Citius Holidays",
      url: "https://www.citiusholidays.com/mice",
    });
    expect(metadata.twitter).toMatchObject({
      card: "summary_large_image",
      images: ["/social/mice.jpg"],
      title: "MICE | Citius Holidays",
    });
    expect(
      socialMetadata("home", { description: "", title: "Citius Holidays" }).openGraph.title
    ).toBe("Citius Holidays");
  });
});
