import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { getPublicOffices } from "@/data/publicContacts";
import OfficeMap from "./OfficeMap";

const pageOf = (markup) => new JSDOM(markup).window.document;

describe("Contact office maps", () => {
  for (const office of getPublicOffices("contact")) {
    const map = () => pageOf(renderToStaticMarkup(<OfficeMap office={office} />));

    test(`${office.city}: a map kept in the site, loaded late, that says where the office is`, () => {
      const image = map().querySelector("img");
      const source = new URL(image.getAttribute("src"), "https://site.test");
      const picture = source.searchParams.get("url") ?? source.pathname;
      expect(source.origin).toBe("https://site.test");
      expect(picture).toContain(`map-${office.id}.png`);
      expect(existsSync(join(process.cwd(), "public", picture))).toBe(true);
      expect(image.getAttribute("loading")).toBe("lazy");
      expect(image.getAttribute("alt")).toContain(office.address.contact);
    });

    test(`${office.city}: credits OpenStreetMap, and only links out to it`, () => {
      const links = [...map().querySelectorAll("a")];
      expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
        ["© OpenStreetMap contributors", "https://www.openstreetmap.org/copyright"],
      ]);
      expect(map().querySelector("iframe, script")).toBeNull();
    });
  }
});
