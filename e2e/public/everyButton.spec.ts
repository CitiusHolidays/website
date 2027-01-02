import { expect, type Page, test } from "@playwright/test";
import { comeToRest } from "../helpers/layout";
import { PUBLIC_PAGES, SIGNED_IN_PAGES } from "./publicPages";

/**
 * Every button of every public page is pressed, and something has to happen: the page changes, moves,
 * takes the focus elsewhere, asks a server or leaves. Every link within the site has to lead somewhere.
 */
test.describe.configure({ mode: "parallel" });
test.use({ reducedMotion: "reduce", video: "off", viewport: { height: 1000, width: 1440 } });

const WAIT_MS = 600;
/** Buttons that show what is already chosen, and change nothing when it is chosen again. */
const CHOSEN = ["aria-pressed", "aria-selected", "aria-current", "aria-checked"];
/** "Been here: Somnath" does for one place what it does for every other, and so does "Page 2". */
const samePress = (name: string) => name.replace(/: .+$/, "").replace(/\d+/g, "0");

/** What a person sees and where they are, as one text that differs after any change. */
const lookAt = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    const values = [...document.querySelectorAll("input, textarea, select")].map((field) =>
      "checked" in field ? `${"value" in field ? field.value : ""}${field.checked}` : ""
    );
    return [
      location.href,
      Math.round(window.scrollX),
      Math.round(window.scrollY),
      active?.tagName,
      active?.id,
      document.body.outerHTML,
      ...values,
    ].join("|");
  });

/**
 * A person reads what a press did before the next one. Sacred Bharat takes a second press within 450 ms
 * for the same press, so that a double click does not undo itself, and the planner moves a place to
 * another list, which takes the old button off the page while it is being reached for.
 */
const READING_MS = 500;
const STILL_MS = 250;
const PATIENCE_MS = 2000;
async function readThePage(page: Page, pressedAt: number) {
  await page.waitForTimeout(Math.max(0, pressedAt + READING_MS - Date.now()));
  const until = Date.now() + PATIENCE_MS;
  let seen = await lookAt(page).catch(() => "");
  for (let since = Date.now(); Date.now() - since < STILL_MS && Date.now() < until; ) {
    await page.waitForTimeout(50);
    const now = await lookAt(page).catch(() => "");
    if (now !== seen) {
      seen = now;
      since = Date.now();
    }
  }
}

async function buttonsOf(page: Page) {
  return await page.locator("button:visible").evaluateAll(
    (buttons, chosen) =>
      buttons.flatMap((button, index) => {
        const isChosen = chosen.some((state) => button.getAttribute(state) === "true");
        const isOff = button.matches(":disabled, [aria-disabled=true]");
        const name = (button.getAttribute("aria-label") ?? button.textContent ?? "").trim();
        return isChosen || isOff ? [] : [{ index, name }];
      }),
    CHOSEN
  );
}

for (const { path, url } of PUBLIC_PAGES) {
  test(`@layout every button of ${path} does something`, async ({ page }) => {
    test.setTimeout(120_000);
    let asked = 0;
    // A share, a copy, a download or a new window shows nothing on the page itself.
    const count = () => {
      asked += 1;
    };
    await page.addInitScript(() => {
      const note = () => console.debug("left the page");
      navigator.share = () => Promise.resolve(note());
      navigator.clipboard.writeText = () => Promise.resolve(note());
      window.print = note;
    });
    page.on("request", (request) => {
      if (request.method() !== "GET") {
        asked += 1;
      }
    });
    page.on("popup", count);
    page.on("download", count);
    page.on("filechooser", count);
    page.on("console", (message) => {
      if (message.text() === "left the page") {
        count();
      }
    });
    await page.goto(url, { waitUntil: "networkidle" });
    await comeToRest(page);
    const home = page.url();
    const done = new Set<string>();
    const dead: string[] = [];
    let pressedAt = 0;
    for (;;) {
      await readThePage(page, pressedAt);
      const next = (await buttonsOf(page)).find(({ name }) => !done.has(samePress(name)));
      if (!next) {
        break;
      }
      done.add(samePress(next.name));
      const button = page.locator("button:visible").nth(next.index);
      await button.scrollIntoViewIfNeeded();
      const [before, askedBefore] = [await lookAt(page), asked];
      const box = await button.boundingBox();
      // A button for readers and the keyboard is there, but too small for a mouse.
      await (box && box.width > 2
        ? button.click({ timeout: 5000 }).catch(() => undefined)
        : button.press("Enter"));
      pressedAt = Date.now();
      const until = pressedAt + WAIT_MS;
      while (
        Date.now() < until &&
        asked === askedBefore &&
        (await lookAt(page).catch(() => "")) === before
      ) {
        await page.waitForTimeout(40);
      }
      if (asked === askedBefore && (await lookAt(page).catch(() => "")) === before) {
        dead.push(next.name);
      }
      if (page.url() !== home || (await page.getByRole("dialog").count()) > 0) {
        await page.goto(home, { waitUntil: "load" });
        await comeToRest(page);
      }
    }
    expect(dead, "nothing happened when these were pressed").toEqual([]);
  });

  test(`@layout every link of ${path} leads somewhere`, async ({ page, request }) => {
    await page.goto(url, { waitUntil: "networkidle" });
    const { away, lost } = await page.evaluate(() => {
      const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")];
      const here = links.filter(
        ({ hash, origin, pathname }) =>
          hash && origin === location.origin && pathname === location.pathname
      );
      return {
        away: [
          ...new Set(
            links.filter(({ origin }) => origin === location.origin).map(({ pathname }) => pathname)
          ),
        ],
        lost: here
          .filter(({ hash }) => !document.getElementById(decodeURIComponent(hash.slice(1))))
          .map(({ hash, textContent }) => `${textContent?.trim()} to ${hash}`),
      };
    });
    const answers = await Promise.all(
      away.map(async (address) => ({
        address,
        status: (await request.get(address, { maxRedirects: 0 })).status(),
      }))
    );
    expect(lost, "no such place on this page").toEqual([]);
    const gone = answers.filter(
      ({ address, status }) =>
        status >= 400 && address !== url && !SIGNED_IN_PAGES.includes(address)
    );
    expect(gone, "no such page").toEqual([]);
  });
}
