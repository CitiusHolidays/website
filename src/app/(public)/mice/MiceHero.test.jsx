import { describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import MiceHero from "./MiceHero";

const NOT_DIGITS = /\D/g;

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
    expect(text).toContain("5 nights · 30 travellers · from Mumbai");
  });

  test("The sample's three costs add up to its price for one person", () => {
    const page = new JSDOM(renderToStaticMarkup(<MiceHero />)).window.document;
    const rupees = [...page.querySelectorAll("figure dd")].map((node) =>
      Number(node.textContent.replaceAll(NOT_DIGITS, ""))
    );
    const [perPerson, ...costs] = rupees;
    expect(rupees).toEqual([98_000, 60_000, 32_000, 6000]);
    expect(costs.reduce((sum, cost) => sum + cost, 0)).toBe(perPerson);
  });
});
