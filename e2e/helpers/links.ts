import { expect, type Locator, test } from "@playwright/test";
import {
  expectLinkOpened,
  hasRecordPages,
  openedPart,
  recordCodesIn,
  type WorkspacePage,
} from "./workspacePages";

/** Addresses this journey may not follow: another program, a file, or a page this run does not build. */
const LEFT_TO_READ = /^(?:mailto:|tel:|https?:|\/api\/|\/(?!portal(?:[/?#]|$)))/;

export const withoutIds = (href: string) => href.replace(/[A-Za-z0-9_]{32}/g, "…");

export interface FoundLink {
  href: string;
  /** The heading of the block it is in, "" outside of one. */
  section: string;
  /** What the link says, or its label when it only shows an icon. */
  words: string;
}

/**
 * The links of a part, except a row's own, which openRow presses. In a table one link of a kind stands
 * for the same link of every row.
 */
export async function linksOf(part: Locator): Promise<FoundLink[]> {
  const found = await part
    .locator("a[href]:not([data-record-opener])")
    .evaluateAll((links: HTMLElement[]) =>
      links
        .filter((link) => link.checkVisibility({ visibilityProperty: true }))
        .filter((link) => link.getAttribute("aria-current") !== "page")
        .map((link) => ({
          href: link.getAttribute("href") ?? "",
          inTable: link.closest("tbody tr") !== null,
          section: link.closest("section")?.querySelector("h2")?.textContent ?? "",
          words: (link.getAttribute("aria-label") ?? link.innerText).replace(/\s+/g, " ").trim(),
        }))
    );
  const kinds = new Map(
    found.map(({ href, inTable, section, words }) => [
      inTable ? withoutIds(href) : href,
      { href, section, words },
    ])
  );
  // A record page's link to its own list goes Back by itself, so the sidebar journey's Back covers it.
  return [...kinds.values()].filter(({ href }) => !hasRecordPages(href));
}

/** Presses a link and sees what it names: a section of this page, or a page and its record. */
export async function followLink(
  part: Locator,
  { href, words }: FoundLink,
  pages: readonly WorkspacePage[]
) {
  const page = part.page();
  if (LEFT_TO_READ.test(href)) {
    return;
  }
  await part
    .locator(`a[href=${JSON.stringify(href)}]`)
    .filter({ visible: true })
    .first()
    .click();
  if (href.startsWith("#")) {
    const section = page.locator(`[id=${JSON.stringify(href.slice(1))}]`);
    await expect(section).toBeInViewport();
    await expect(section).toBeFocused();
    return;
  }
  await expectLinkOpened(page, href, pages);
  // A link that names a record by its code must show that record.
  for (const code of recordCodesIn(words)) {
    await expect(openedPart(page)).toContainText(code, { useInnerText: true });
  }
}

/** Presses these links of a part, brought back by `open` before the first and after each that led away. */
export async function followEveryLink(
  links: readonly FoundLink[],
  open: () => Promise<Locator>,
  pages: readonly WorkspacePage[]
) {
  let part: Locator | null = null;
  for (const link of links.filter(({ href }) => !LEFT_TO_READ.test(href))) {
    await test.step(`the link "${link.words.slice(0, 60)}" leads to ${withoutIds(link.href)}`, async () => {
      part ??= await open();
      await followLink(part, link, pages);
    });
    if (!link.href.startsWith("#")) {
      part = null;
    }
  }
  return links.map(({ href }) => withoutIds(href));
}
