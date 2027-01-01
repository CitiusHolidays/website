import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { E2eRoleProfileKey } from "../fixtures/staffProfiles";
import { followEveryLink, linksOf, withoutIds } from "./links";
import { isPressedElsewhere, placeOf } from "./savingButtons";
import {
  hasRecordPages,
  openPage,
  openRow,
  recordDrawer,
  recordRows,
  WAITING,
  type WorkspacePage,
  workspaceMain,
  workspaceOf,
} from "./workspacePages";

/**
 * Buttons that write to the shared company, by the start of their name. One press here would change
 * what other journeys read, so each is left to the spec that savingButtons.ts names for it.
 */
const WRITES =
  /^(?:A room of their own$|All applied for$|All granted$|Approve|Archive|Clear all|Clock|Convert|Disable|Dismiss|Enable|Finance approve|Give \d|Granted, |Mark |Move to|Not travelling$|Put them together$|Resend|Reset|Restore|Save|Send|Sign out|Start pilot|Stop pilot|Submit|Take out|Travelling after all$)/i;
/** A menu's lines that only copy text, or say why something is not possible. */
const QUIET_LINES = /^(?:Copy|Retained)/;

/** Whatever opens over a page, but not the record drawer: a drawer is one of the parts to press. */
const LAYERS =
  '[role="dialog"]:not([data-testid="portal-record-drawer"]), [role="alertdialog"], [role="menu"], [role="listbox"]';

interface Sweep {
  /** Brings the part to press into view, also after a press led away from it. */
  open: () => Promise<Locator>;
  page: Page;
  /** Kinds to leave out: already pressed for another role. */
  skip?: ReadonlyMap<string, string>;
}

/** Its figures, codes and names change, but it is the same button. */
const kindOf = (name: string) =>
  name
    .replace(
      /^((?:Copy PNR|Details:|Edit|More actions for|Needs attention:|Note:|Show only)) .*/,
      "$1"
    )
    .replace(/^(Unread|Read) (?!·).*/, "$1 notice")
    .replace(/\d+|…/g, "0");

/** Every kind of button in a part that can be pressed now, by the name of the first of that kind. */
async function everyKindOf(part: Locator) {
  const found = await part.locator("button").evaluateAll((buttons: HTMLElement[]) => {
    const names = new Set<string>();
    // A wide table draws its header twice, and only one copy takes the keyboard and the pointer.
    for (const button of [...buttons].sort((first, second) => second.tabIndex - first.tabIndex)) {
      delete button.dataset.press;
      const isChosen = ["aria-pressed", "aria-selected"].some(
        (state) => button.getAttribute(state) === "true"
      );
      // Recovery's names: the one whose explanation is open beside them has nothing more to open.
      const isOpenName = button.matches("[data-recovery-name][aria-current='true']");
      const isLeftOut =
        isOpenName ||
        button.matches(":disabled, [aria-disabled='true'], [role='tab'], [data-record-opener]") ||
        !button.checkVisibility({ visibilityProperty: true });
      const name = (button.getAttribute("aria-label") ?? button.innerText)
        .replace(/\s+/g, " ")
        .trim();
      if (!(isChosen || isLeftOut || names.has(name))) {
        names.add(name);
        // Marked, because its place among the buttons changes as the page goes on loading.
        button.dataset.press = name;
      }
    }
    return [...names];
  });
  const kinds = new Map<string, string>();
  for (const name of found) {
    const kind = kindOf(name);
    kinds.set(kind, kinds.get(kind) ?? name);
  }
  return kinds;
}

/** The buttons of a part that a press should change something with. */
async function buttonsOf(part: Locator) {
  const kinds = await everyKindOf(part);
  return new Map([...kinds].filter(([kind]) => !WRITES.test(kind)));
}

const layersOf = (page: Page) => page.locator(LAYERS).filter({ visible: true });
const hasLayers = async (page: Page) => (await layersOf(page).count()) > 0;

/**
 * Counts what a person could notice after a press: new or changed content, a control's new state, a
 * jump to another part of the page, or a copy to the clipboard. The pressed button showing that it is
 * busy is no answer, so of that button itself only its on or off and open or closed count.
 */
async function watchForChange(page: Page, button: Locator | null) {
  await page.evaluate(() => {
    const { body } = document;
    if (body.dataset.pressChanges !== undefined) {
      return;
    }
    body.dataset.pressChanges = "0";
    const add = (changes: number) => {
      body.dataset.pressChanges = String(Number(body.dataset.pressChanges) + changes);
    };
    const { clipboard } = navigator;
    const writeText = clipboard.writeText.bind(clipboard);
    clipboard.writeText = (text) => {
      add(1);
      return writeText(text);
    };
    const { scrollIntoView } = Element.prototype;
    Element.prototype.scrollIntoView = function jump(options) {
      add(1);
      scrollIntoView.call(this, options);
    };
    new MutationObserver((records) => {
      const isAnswer = ({ attributeName, target }: MutationRecord) => {
        const element = target instanceof Element ? target : target.parentElement;
        const isPressed = Boolean(element?.closest("[data-press-now]"));
        // The menu around the page keeps its own counts up to date.
        const isMenu = !element?.closest("#portal-main") && Boolean(element?.closest("aside, nav"));
        // A picture that is drawn larger, smaller or turned changes nothing else. It answers only the
        // buttons of its own frame: another one can still be on its way.
        const isSize = ["height", "style", "width"].includes(attributeName ?? "");
        const frame = document.querySelector("[data-press-now]")?.closest("section");
        if (isSize && !(element?.matches("canvas, img") && frame?.contains(element))) {
          return false;
        }
        return (
          target !== body &&
          !isMenu &&
          (!isPressed || /^aria-(?:checked|expanded|pressed|sort)$/.test(attributeName ?? ""))
        );
      };
      add(records.filter(isAnswer).length);
    }).observe(document.body, {
      attributeFilter: [
        "aria-busy",
        "aria-checked",
        "aria-expanded",
        "aria-pressed",
        "aria-sort",
        "disabled",
        "height",
        "src",
        "style",
        "width",
      ],
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
  });
  await button?.evaluate((element) => {
    for (const earlier of document.querySelectorAll("[data-press-now]")) {
      earlier.removeAttribute("data-press-now");
    }
    element.setAttribute("data-press-now", "");
  });
  // What the page was still loading is no answer either.
  await settle(page);
  await page.evaluate(() => {
    document.body.dataset.pressChanges = "0";
  });
}

/** Something changed, or the focus went on to another part of the page, as a jump to a section does. */
const changesSeen = (page: Page) =>
  page.evaluate(() => {
    const { activeElement, body } = document;
    const hasMoved =
      activeElement instanceof HTMLElement &&
      activeElement !== body &&
      activeElement.dataset.press === undefined;
    return hasMoved || Number(body.dataset.pressChanges) > 0;
  });

/** Whether `press` led to `happened`, a file picker or a new tab. */
async function reacts(
  page: Page,
  press: () => Promise<void>,
  happened: () => Promise<boolean>,
  patience = 5000
) {
  let hasOpened = false;
  const note = () => {
    hasOpened = true;
  };
  page.once("filechooser", note);
  page.once("popup", note);
  await press();
  // Not a loop on the clock: in a flow that runs ahead, while the code of a form is still being read.
  const hasReacted = await expect
    .poll(async () => hasOpened || (await happened()), {
      intervals: [10, 20, 50],
      timeout: patience,
    })
    .toBe(true)
    .then(
      () => true,
      () => false
    );
  page.off("filechooser", note);
  page.off("popup", note);
  return hasReacted;
}

/** Closes what a press opened over the part. False when the part has to be opened again. */
async function returnTo(part: Locator, address: string) {
  const page = part.page();
  await settle(page);
  for (let presses = 0; presses < 3 && page.url() === address; presses += 1) {
    const open = await layersOf(page).count();
    if (open === 0) {
      return await part.isVisible();
    }
    await page.keyboard.press("Escape");
    await expect
      .poll(() => layersOf(page).count(), { intervals: [20, 50, 100], timeout: 1000 })
      .toBeLessThan(open)
      .catch(() => undefined);
  }
  return false;
}

/** What the page itself shows, without the menus and windows over it. */
const shownOn = (page: Page) =>
  page
    .locator("#portal-main")
    .evaluate((main) => `${main.querySelectorAll("input, textarea").length} ${main.textContent}`);

/** Waits until a press has finished changing the page: a window it opens can come after its first sign. */
async function settle(page: Page, quiet = 120) {
  const deadline = Date.now() + 2000;
  let last = "";
  let since = Date.now();
  while (Date.now() < deadline && Date.now() - since < quiet) {
    const now = `${page.url()} ${await page.locator("body").getAttribute("data-press-changes")}`;
    if (now !== last) {
      last = now;
      since = Date.now();
    }
    await page.waitForTimeout(20);
  }
}

/** Presses each line of an open menu. The menu closing is no answer: a line must open or say something. */
async function deadLines(page: Page, openMenu: (afresh: boolean) => Promise<void>, seen: string[]) {
  const lines = page.getByRole("menuitem").filter({ visible: true });
  const namesShown = async () =>
    (await lines.allInnerTexts()).map((name) => name.replace(/\s+/g, " ").trim());
  const names = await namesShown();
  seen.push(...names);
  const dead: string[] = [];
  for (const name of names) {
    const index = (await namesShown()).indexOf(name);
    const line = lines.nth(index);
    if (
      index < 0 ||
      WRITES.test(name) ||
      QUIET_LINES.test(name) ||
      (await line.isDisabled()) ||
      (await line.getAttribute("aria-checked")) === "true" ||
      (await line.getAttribute("aria-current")) !== null
    ) {
      continue;
    }
    const address = page.url();
    const before = await shownOn(page);
    const answered = await reacts(
      page,
      () => line.click({ timeout: 5000 }),
      async () =>
        page.url() !== address ||
        (await page
          .locator(
            '[role="dialog"]:not([data-testid="portal-record-drawer"]), [role="alertdialog"]'
          )
          .last()
          .isVisible()) ||
        (await shownOn(page)) !== before
    );
    if (!answered) {
      dead.push(name);
    }
    // A line can open its form in the record itself, which no Escape closes.
    await openMenu(!(await hasLayers(page)) && (await shownOn(page)) !== before);
  }
  return dead;
}

/** A page of a PDF has this size until something is drawn on it. */
const UNDRAWN = { height: 150, width: 300 };

/** Whether every picture of a part that shows is drawn. */
const isDrawn = (part: Locator) =>
  part
    .locator("canvas, img")
    .evaluateAll(
      (pictures, { height, width }) =>
        pictures
          .filter((picture) => picture.checkVisibility())
          .every((picture) =>
            picture instanceof HTMLCanvasElement
              ? picture.width !== width || picture.height !== height
              : !(picture instanceof HTMLImageElement) || picture.complete
          ),
      UNDRAWN
    );

/** Waits until every picture of a part is drawn, for one that comes late would answer for any button. */
const waitUntilDrawn = (part: Locator) =>
  expect.poll(() => isDrawn(part), { timeout: 15_000 }).toBe(true);

/**
 * A part's own data can come after its frame, and the buttons of a passport only with its picture. So it
 * is read once nothing in it waits, its pictures are drawn and its buttons have stopped changing.
 */
async function waitUntilWhole(part: Locator) {
  const deadline = Date.now() + 15_000;
  let last = "";
  let since = Date.now();
  while (Date.now() < deadline && Date.now() - since < 300) {
    const now = (await part.locator("button, a").allInnerTexts()).join("\n");
    const isWaiting = (await part.locator(WAITING).filter({ visible: true }).count()) > 0;
    if (now !== last || isWaiting || !(await isDrawn(part))) {
      last = now;
      since = Date.now();
    }
    await part.page().waitForTimeout(50);
  }
}

/** Presses every button of a part, and every line of the menus they open. Returns those that did nothing. */
async function findDeadButtons({ open, page, skip }: Sweep) {
  let part = await open();
  const address = page.url();
  await waitUntilWhole(part);
  // links.spec.ts presses every link on Home, for every role.
  const links = new URL(address).pathname === "/portal" ? [] : await linksOf(part);
  // What saves with one press is seen here and pressed elsewhere.
  const seen = [...(await everyKindOf(part)).values()];
  const kinds = [...(await buttonsOf(part))].filter(([kind]) => !skip?.has(kind));
  const dead: string[] = [];
  const pressed: string[] = [];

  /** The button, brought back when an earlier press hid it. Null when that press took it away for good. */
  const find = async (kind: string) => {
    let name = (await buttonsOf(part)).get(kind);
    if (name === undefined) {
      part = await open();
      // While the page loads again a button can be away or have another name, and would be passed over.
      await waitUntilWhole(part);
      name = (await buttonsOf(part)).get(kind);
    }
    return name === undefined ? null : part.locator(`[data-press=${JSON.stringify(name)}]`);
  };

  /** Presses it, once more when a window that an earlier press opened late lies over it. */
  const press = async (kind: string) => {
    const button = await find(kind);
    await waitUntilDrawn(part);
    await watchForChange(page, button);
    try {
      await button?.click({ timeout: 1500 });
    } catch {
      if (!(await returnTo(part, address))) {
        part = await open();
      }
      const again = await find(kind);
      await watchForChange(page, again);
      await again?.click({ timeout: 5000 });
    }
  };

  const menu = page.getByRole("menu").filter({ visible: true });
  const openMenu = async (kind: string, afresh: boolean) => {
    await expect(async () => {
      if (!(await returnTo(part, address)) || afresh) {
        part = await open();
      }
      await press(kind);
      await expect(menu).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
  };

  for (const [kind, name] of kinds) {
    const button = await find(kind);
    if (!button) {
      continue;
    }
    pressed.push(name);
    const opensMenu = (await button.getAttribute("aria-haspopup")) === "menu";
    const answers = (patience?: number) =>
      reacts(
        page,
        () => press(kind),
        async () => page.url() !== address || (await changesSeen(page)),
        patience
      );
    let isAlive = await answers();
    await settle(page);
    // With nothing opened, the change may have been the page's own, so the button is pressed again. One
    // that has gone, turned on or taken another name has answered.
    if (
      isAlive &&
      page.url() === address &&
      !(await hasLayers(page)) &&
      (await buttonsOf(part)).has(kind)
    ) {
      isAlive = await answers(1000);
      // One that opened something in the page itself has no more to do there. A fresh page tells.
      if (!isAlive) {
        part = await open();
        await page.waitForLoadState("networkidle");
        await settle(page, 500);
        isAlive = await answers();
      }
    }
    if (!isAlive) {
      dead.push(name);
    }
    if (isAlive && opensMenu) {
      await expect(menu).toBeVisible();
      const found = await deadLines(page, (afresh) => openMenu(kind, afresh), seen);
      dead.push(...found.map((line) => `${name}: ${line}`));
    }
    if (!(await returnTo(part, address))) {
      part = await open();
    }
  }
  const place = placeOf(address);
  const saves = seen.filter((name) => WRITES.test(name) && !isPressedElsewhere(name, place));
  return { dead, links, pressed, saves };
}

/**
 * Presses every button and every link of a part. Fails with the names of the buttons that did nothing,
 * and of those that save and that no spec presses.
 */
export async function expectNothingDead(
  page: Page,
  role: E2eRoleProfileKey,
  open: Sweep["open"],
  skip?: Known
) {
  // A copy button says nothing when the browser refuses it.
  await page.context().grantPermissions(["clipboard-write"]);
  const { dead, links, pressed, saves } = await findDeadButtons({
    open,
    page,
    skip: skip?.buttons,
  });
  const followed = await followEveryLink(
    links.filter(({ href }) => !skip?.links.has(withoutIds(href))),
    open,
    workspaceOf(role).pages
  );
  await test.info().attach("pressed", { body: [...pressed, ...followed].join("\n") });
  expect(dead, "buttons that did nothing").toEqual([]);
  expect(saves, "buttons that save and that savingButtons.ts names no spec for").toEqual([]);
  return pressed;
}

/** What one role has on a page, so that another need not press it again. */
export interface Known {
  buttons: ReadonlyMap<string, string>;
  links: ReadonlySet<string>;
}

export async function knownOn(part: Locator): Promise<Known> {
  await waitUntilWhole(part);
  return {
    buttons: await everyKindOf(part),
    links: new Set((await linksOf(part)).map(({ href }) => withoutIds(href))),
  };
}

/** A page as the part to press, once everything on it has loaded. */
export async function openMain(page: Page, target: WorkspacePage) {
  await openPage(page, target);
  await expect(workspaceMain(page).getByText(/^Loading /)).toHaveCount(0);
  return workspaceMain(page);
}

/** A list's first record as the part to press: its drawer, or its own page. */
export async function openFirstRecord(page: Page, target: WorkspacePage, tab?: string) {
  await openPage(page, target);
  if (tab) {
    await workspaceMain(page).getByRole("tab", { name: tab }).click();
  }
  await openRow(page, target.href, recordRows(page).first());
  return hasRecordPages(target.href) ? workspaceMain(page) : recordDrawer(page);
}
