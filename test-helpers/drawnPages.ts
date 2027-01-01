import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { startLayoutCheck } from "@/flows/browser/layoutCheck";
import { type AppStyles, prepareStyles } from "@/flows/browser/styles";

const ROOT = resolve(import.meta.dir, "..");
const CLASS_NAME = /\.([a-zA-Z][\w-]*)/g;
const DESKTOP_HEIGHT = 900;
const HEIGHTS = new Map([
  [320, 568],
  [390, 844],
  [1280, 720],
]);

export interface DrawnPage {
  /** Attributes of `body`, which the app sets while it runs. */
  marks?: string;
  markup: string;
  name: string;
  width: number;
}

/** A CSS module as its page gets it, with the class names that the test's import was given. */
export function moduleStyles(path: string, names: Record<string, string>) {
  return readFileSync(resolve(ROOT, path), "utf8").replace(CLASS_NAME, (whole, name) =>
    names[name] ? `.${names[name]}` : whole
  );
}

/**
 * Draws public pages with the site's own styles in a real layout engine, and says what a person cannot
 * reach on each: what lies under something else wherever the page is scrolled to, and what runs past the
 * edge of the window.
 */
export async function unreachableOn(pages: readonly DrawnPage[], extraCss = "") {
  const { css }: AppStyles = await globalThis.Bun.file(await prepareStyles(ROOT)).json();
  const check = startLayoutCheck({ css: `${css}${extraCss}`, root: ROOT });
  for (const { marks = "", markup, name, width } of pages) {
    check.take({
      height: HEIGHTS.get(width) ?? DESKTOP_HEIGHT,
      html: `<body ${marks}><div class="public-site">${markup}</div></body>`,
      name: `${name} ${width}`,
      parts: [name],
      phone: width < 768,
      width,
    });
  }
  const { faults, screens } = await check.finish();
  if (screens !== pages.length) {
    throw new Error(`Only ${screens} of ${pages.length} pages were drawn`);
  }
  return faults.flatMap((each) => each.faults.map((fault) => `${each.screen}: ${fault}`));
}

const LEGAL_LINK = /"(?:Terms & Conditions|Billing Policy|Privacy Policy)" lies under/;
export const coveredLegalLinks = (faults: readonly string[]) =>
  faults.filter((fault) => LEGAL_LINK.test(fault));
