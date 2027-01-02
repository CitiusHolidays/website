import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import type { Metadata } from "next";

/**
 * Every page, read from the folders, so a new one is checked too. What the Staff Workspace shows on
 * its pages is opened for each role in src/flows/everyPage.flow.tsx.
 */
const HERE = import.meta.dir;
const PAGE = /(?:^|\/)page\.(?:js|tsx)$/;
const FOLDER_ONLY = /\/?\([^)]+\)/g;
/** Pages for one person: signing in, their account, a link sent to them. */
const PERSONAL = /^(?:\((?:auth|authenticated)\)|app|tour-feedback)\//;
const REDIRECTS = /\bredirect\(/;

interface PageFile {
  default?: () => void;
  generateMetadata?: () => void;
  metadata?: Metadata;
}

const before = { ...process.env };
Object.assign(process.env, {
  NEXT_PUBLIC_CONVEX_SITE_URL: "https://made-up.convex.site",
  NEXT_PUBLIC_CONVEX_URL: "https://made-up.convex.cloud",
  NEXT_PUBLIC_SANITY_DATASET: "made-up",
  NEXT_PUBLIC_SANITY_PROJECT_ID: "madeup",
  VERCEL_ENV: "production",
});
afterAll(() => {
  process.env = before;
});

const pages = readdirSync(HERE, { recursive: true })
  .map(String)
  .filter((file) => PAGE.test(file))
  .map((file) => ({ address: `/${dirname(file)}`.replace(FOLDER_ONLY, "") || "/", file }))
  .sort((left, right) => left.file.localeCompare(right.file));

/** The addresses that search engines are told to leave alone. */
async function hiddenFromSearch() {
  const { default: robots } = await import("./robots");
  const { rules } = fromAny<{ rules: { disallow?: string[] }[] }, unknown>(robots());
  return rules.flatMap(({ disallow }) => disallow ?? []);
}

describe("every page", () => {
  for (const { address, file } of pages) {
    test(`${address} loads, has a title, and stays out of search when it is personal`, async () => {
      const path = join(HERE, file);
      const page = fromAny<PageFile, unknown>(await import(path));
      expect(page.default).toBeFunction();
      // Pages of the Staff Workspace are titled by what they show. The flow reads that title.
      const elsewhere = file.startsWith("portal/") || REDIRECTS.test(readFileSync(path, "utf8"));
      const isTitled = Boolean(page.metadata?.title ?? page.generateMetadata) || elsewhere;
      expect(isTitled ? "" : `src/app/${file} has no title: export metadata with one`).toBe("");
      if (PERSONAL.test(file)) {
        const hidden = await hiddenFromSearch();
        const isHidden = hidden.some((prefix) => address.startsWith(prefix));
        expect(isHidden ? "" : `src/app/robots lets search engines read ${address}`).toBe("");
      }
    });
  }
});
