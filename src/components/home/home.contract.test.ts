import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const HOME_DIRECTORY = "src/components/home";
const HOME_SOURCES = readdirSync(HOME_DIRECTORY)
  .filter((file) => file.endsWith(".js") && !file.includes(".test."))
  .map((file) => ({ file, source: readFileSync(join(HOME_DIRECTORY, file), "utf8") }));
const HERO_SOURCE = readFileSync(join(HOME_DIRECTORY, "WindowStage.js"), "utf8");
const SERVICES_SOURCE = readFileSync(join(HOME_DIRECTORY, "FlightServices.js"), "utf8");
const MANSAROVAR_CAMPAIGN = /mansarovar/i;
const OUT_OF_BOUNDARY_MEDIA = ["/gallery/account/", "/images/auth/", "/images/sacred-bharat/"];
// The public pilgrimage trails own /gallery/spiritual/. Only the Trails band,
// which links into those trails, may show their photographs; the hero may not.
const PILGRIMAGE_GALLERY = "/gallery/spiritual/";
const PILGRIMAGE_GALLERY_SECTIONS = ["TrailsBand.js"];

describe("Homepage media contract", () => {
  test("the hero film follows the public media policy behind a local poster", () => {
    expect(HERO_SOURCE).not.toMatch(MANSAROVAR_CAMPAIGN);
    expect(HERO_SOURCE).toContain('import Kashmir from "@/static/places/kashmir.webp"');
    expect(HERO_SOURCE).toContain("heroMediaDecision");
    expect(HERO_SOURCE).toContain("<video");
    expect(HERO_SOURCE).not.toContain(PILGRIMAGE_GALLERY);
  });

  test("service rows show real responsive photographs", () => {
    expect(SERVICES_SOURCE).toContain("src: Goa");
    expect(SERVICES_SOURCE).toContain("src: GLOBAL_VOYAGES_IMAGE");
    expect(SERVICES_SOURCE).toContain("src: F1_RACE_IMAGE");
    expect(SERVICES_SOURCE).toContain('src: "/gallery/mice.webp"');
    expect(SERVICES_SOURCE).toContain('import Image from "next/image"');
  });

  test("no home section borrows media from account, auth, or Sacred Bharat surfaces", () => {
    for (const { file, source } of HOME_SOURCES) {
      for (const mediaPath of OUT_OF_BOUNDARY_MEDIA) {
        expect(`${file}: ${source.includes(mediaPath)}`).toBe(`${file}: false`);
      }
    }
  });

  test("only the Trails band shows pilgrimage trail photographs", () => {
    for (const { file, source } of HOME_SOURCES) {
      const allowed = PILGRIMAGE_GALLERY_SECTIONS.includes(file);
      expect(`${file}: ${source.includes(PILGRIMAGE_GALLERY)}`).toBe(
        `${file}: ${allowed && source.includes(PILGRIMAGE_GALLERY)}`
      );
    }
  });
});
