import { describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import MiceHero from "./MiceHero";

describe("The proposal card on the MICE page", () => {
  test("Says its prices are samples, in sight, before the first price", () => {
    const page = new JSDOM(renderToStaticMarkup(<MiceHero />)).window.document;
    const note = [...page.querySelectorAll("figure span")].find(
      (node) => node.textContent === "Sample prices"
    );
    const text = page.querySelector("figure").textContent;

    expect(note).toBeDefined();
    expect(note.closest(".sr-only")).toBeNull();
    expect(note.closest("[class*='max-height']")).toBeNull();
    expect(text.indexOf("Sample prices")).toBeLessThan(text.indexOf("₹"));
    expect(text).toContain("₹2,62,500");
  });
});
