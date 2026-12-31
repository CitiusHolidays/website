import { describe, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { EMAIL_LOGO_URL, EMAIL_TRAVEL_ART_URL } from "@convex/lib/transactionalEmail";
import { JSDOM } from "jsdom";
import { EMAIL_CASES } from "../../test-helpers/emailCases";

/** Gmail cuts an email off at about 102 KB. */
const SIZE_LIMIT = 100_000;
const DARK_RULES = /@media \(prefers-color-scheme:dark\)\{([\s\S]*)\}\s*$/;
const HEX = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i;
const RGB = /^rgb\((\d+), ?(\d+), ?(\d+)\)$/;
const TRAVEL_EMAIL = /^(Booking|Refund|Tax invoice|Trip invite)/;

function luminance(color: string) {
  const channels = HEX.exec(color)
    ?.slice(1)
    .map((part) => Number.parseInt(part, 16));
  const [red, green, blue] = (channels ?? RGB.exec(color)?.slice(1).map(Number) ?? []).map(
    (value) => {
      const part = value / 255;
      return part <= 0.040_45 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    }
  );
  if (red === undefined || green === undefined || blue === undefined) {
    throw new Error(`Not a colour this test can read: "${color}"`);
  }
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, other: string) {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

/** The value set on the element or on the nearest one around it, dark rules first when they apply. */
function nearest(element: HTMLElement, property: "background-color" | "color", dark: Rule[]) {
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    const here = at;
    const darkValue = dark.filter((rule) => here.matches(rule.selector)).at(-1)?.style[property];
    const value = darkValue ?? here.style.getPropertyValue(property);
    if (value) {
      return value;
    }
  }
  throw new Error(`No ${property} around "${element.textContent}"`);
}

interface Rule {
  selector: string;
  style: Partial<Record<"background-color" | "color", string>>;
}

function darkRules(document: Document): Rule[] {
  const css = DARK_RULES.exec(document.querySelector("style")?.textContent ?? "")?.[1] ?? "";
  return css
    .split("}")
    .map((rule) => rule.trim())
    .filter(Boolean)
    .map((rule) => {
      const [selector = "", body = ""] = rule.split("{");
      const style = Object.fromEntries(
        body.split(";").map((line) => line.replace("!important", "").split(":"))
      );
      return { selector, style };
    });
}

function textElements(document: Document) {
  return [...document.body.querySelectorAll<HTMLElement>("*")]
    .filter(
      (element) =>
        !element.closest("[data-skip-in-text]:not(img)") ||
        element.closest("div[data-skip-in-text]")?.textContent?.startsWith("Or ")
    )
    .filter((element) =>
      [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim())
    );
}

/** Outlook on Windows reads what stands in these comments. Every other mail app skips it. */
function asOutlookReadsIt(html: string) {
  return html.replace(/<!--\[if mso\]>([\s\S]*?)<!\[endif\]-->/g, "$1");
}

const TAG = /<(\/?)([a-z][a-z\d]*)\b[^>]*?(\/?)>/gi;
const NEVER_CLOSED = new Set(["br", "hr", "img", "link", "meta"]);

/** Tags that close out of order or not at all. A browser would mend them in silence. */
function leftOpen(html: string) {
  const open: string[] = [];
  const wrong: string[] = [];
  for (const [tag, closing, name = "", selfClosing] of html.matchAll(TAG)) {
    if (closing) {
      if (open.pop() !== name) {
        wrong.push(tag);
      }
    } else if (!(selfClosing || NEVER_CLOSED.has(name))) {
      open.push(name);
    }
  }
  return [...wrong, ...open];
}

const px = (value: string) => Number.parseFloat(value);

describe("the frame of every email", () => {
  for (const [name, build] of EMAIL_CASES) {
    test(name, async () => {
      const { html } = await build();
      const { window } = new JSDOM(html);
      const { document } = window;

      expect(Buffer.byteLength(html)).toBeLessThan(SIZE_LIMIT);

      const pictures = [...document.querySelectorAll("img")];
      const expected = TRAVEL_EMAIL.test(name)
        ? [EMAIL_LOGO_URL, EMAIL_TRAVEL_ART_URL]
        : [EMAIL_LOGO_URL];
      expect(pictures.map((picture) => picture.src)).toEqual(expected);
      expect(pictures[0]?.alt).toBe("Citius Holidays");
      for (const picture of pictures) {
        expect(picture.hasAttribute("alt")).toBe(true);
        expect(picture.width).toBeGreaterThan(0);
        expect(picture.height).toBeGreaterThan(0);
      }

      expect(document.querySelectorAll("h1")).toHaveLength(1);
      const outlook = asOutlookReadsIt(html);
      expect(leftOpen(outlook)).toEqual([]);
      const seen = new JSDOM(outlook).window.document;
      expect(seen.querySelector(".sheet")?.parentElement?.closest("table")?.width).toBe("600");
      // Everyone else must not see that table: its fixed width would run off a phone.
      expect(document.querySelectorAll('table[width="600"]')).toHaveLength(0);
      expect(html).not.toContain("@font-face");
      for (const table of document.querySelectorAll("table")) {
        expect(table.getAttribute("role")).toBe("presentation");
      }

      const button = document.querySelector("a")?.style;
      expect(
        px(button?.lineHeight ?? "") +
          px(button?.paddingTop ?? "") +
          px(button?.paddingBottom ?? "")
      ).toBeGreaterThanOrEqual(44);

      const words = textElements(document);
      expect(words.length).toBeGreaterThan(4);
      for (const rules of [[], darkRules(document)]) {
        for (const element of words) {
          const text = nearest(element, "color", rules);
          const behind = nearest(element, "background-color", rules);
          expect(
            contrast(text, behind),
            `"${element.textContent}" is ${text} on ${behind}`
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      window.close();
    });
  }

  test("the dark colours are read from the email, so the check above covers them", async () => {
    const { html } = (await EMAIL_CASES.get("Trip invite")?.()) ?? { html: "" };
    const { window } = new JSDOM(html);
    expect(darkRules(window.document).map((rule) => rule.selector)).toEqual([
      "body,.page",
      ".card",
      ".details",
      ".row",
      ".ink",
      ".muted",
    ]);
    window.close();
  });
});

describe("the pictures emails load", () => {
  const file = (url: string) => `public${new URL(url).pathname}`;

  test("the new ones are in the website and small", () => {
    for (const url of [EMAIL_LOGO_URL, EMAIL_TRAVEL_ART_URL]) {
      expect(statSync(file(url)).size).toBeLessThan(40_000);
    }
  });

  test("the logo in emails already sent stays where it was", () => {
    expect(existsSync("public/images/email/citius-logo-v1.jpg")).toBe(true);
  });
});
