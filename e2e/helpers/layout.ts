import { expect, type Page } from "@playwright/test";
import knownFaults from "../layout/known-faults.json";
import { findLayoutFaults } from "./layoutRules";

/** The accessibility standard's smallest target (WCAG 2.2, 2.5.8). The design asks for 44. */
const SMALLEST_TARGET = 24;
const PHONE_WIDTH = 640;
/** What waits: a part that says so, or a grey stand-in. */
const WAITING = '[aria-busy="true"], [class*="animate-pulse"]';
const PATIENCE_MS = 15_000;
/** Counts and names from the server come in one by one, and nothing on screen says so. */
const QUIET_MS = 250;
const QUIET_PATIENCE_MS = 2000;
const LOOK_AGAIN_MS = 8000;

export const SIZES = [
  { height: 844, name: "phone", width: 390 },
  { height: 1000, name: "computer", width: 1440 },
] as const;

/** Nothing on screen is loading, and every font and moving part has come to rest. */
export async function comeToRest(page: Page) {
  await page.waitForFunction(
    (waiting) => {
      const isBusy = [...document.querySelectorAll(waiting)].some((part) => part.checkVisibility());
      const isMoving = document.getAnimations().some(({ effect, playState, timeline }) => {
        const { iterations } = effect?.getComputedTiming() ?? {};
        // One that follows the scrolling, or has no end, never comes to rest.
        return (
          playState === "running" &&
          iterations !== Number.POSITIVE_INFINITY &&
          timeline instanceof DocumentTimeline
        );
      });
      return !(isBusy || isMoving) && document.fonts.status === "loaded";
    },
    WAITING,
    { timeout: PATIENCE_MS }
  );
  await page.evaluate(
    ([quiet, patience]) =>
      new Promise<void>((resolve) => {
        const finish = () => {
          observer.disconnect();
          resolve();
        };
        let timer = setTimeout(finish, quiet);
        const observer = new MutationObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(finish, quiet);
        });
        observer.observe(document.body, { characterData: true, childList: true, subtree: true });
        // Something that ticks on never goes quiet.
        setTimeout(finish, patience);
      }),
    [QUIET_MS, QUIET_PATIENCE_MS]
  );
}

interface KnownFault {
  fault: string;
  screen: string;
  why: string;
}
/** An empty list says nothing of what belongs in it. */
export const known: readonly KnownFault[] = knownFaults;

/** What is wrong on this screen now, by the name it has in known-faults.json. */
async function faultsNow(page: Page, isPhone: boolean) {
  await comeToRest(page);
  const found = await page.evaluate(findLayoutFaults, { isPhone, smallestTarget: SMALLEST_TARGET });
  return new Map(found.map(({ part, rule, what }) => [`${rule}: ${part}`, what]));
}

/**
 * Nothing on this screen is drawn wrongly, but for the faults of today in known-faults.json. Each of
 * those has its reason, and has to go from that list once it is mended.
 */
export async function expectSoundLayout(page: Page, place: string) {
  const isPhone = (page.viewportSize()?.width ?? 0) < PHONE_WIDTH;
  const screen = `${isPhone ? "phone" : "computer"}, ${place}`;
  const today = known.filter((fault) => fault.screen === screen).map(({ fault }) => fault);
  let named = await faultsNow(page, isPhone);
  const until = Date.now() + LOOK_AGAIN_MS;
  // A known fault can need something that is still on its way, such as a count in the menu.
  while (today.some((fault) => !named.has(fault)) && Date.now() < until) {
    named = await faultsNow(page, isPhone);
  }
  const fresh = [...named].filter(([fault]) => !today.includes(fault));
  expect
    .soft(
      fresh.map(([fault, what]) => `${fault}. ${what}`),
      `${screen}: drawn wrongly`
    )
    .toEqual([]);
  expect
    .soft(
      today.filter((fault) => !named.has(fault)),
      `${screen}: mended, so take it out of e2e/layout/known-faults.json`
    )
    .toEqual([]);
}
