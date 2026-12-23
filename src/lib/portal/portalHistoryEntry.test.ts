import { afterEach, beforeEach, expect, test } from "bun:test";
import { stepsBackTo } from "./portalHistoryEntry";

const ORIGIN = "https://citius.test";
const LIST = "/portal/job-cards";
const realWindow = globalThis.window;

function visit(paths: (string | null)[], index = paths.length - 1) {
  Object.assign(globalThis, {
    window: {
      location: { href: `${ORIGIN}/portal/job-cards/jc-1` },
      navigation: {
        currentEntry: { index },
        entries: () => paths.map((path) => ({ url: path && ORIGIN + path })),
      },
    },
  });
}

beforeEach(() => visit([]));
afterEach(() => {
  Object.assign(globalThis, { window: realWindow });
});

test("Counts back to the last visit of the list, whatever its filters", () => {
  visit([LIST, "/portal", `${LIST}?f_status=Open`, `${LIST}/jc-1`]);
  expect(stepsBackTo(LIST)).toBe(-1);
  visit([`${LIST}?f_status=Open`, `${LIST}/jc-1`, "/portal/visa?jc=jc-1", `${LIST}/jc-1`]);
  expect(stepsBackTo(LIST)).toBe(-3);
});

test("Does not take a Job Card, or a page ahead of this one, for the list", () => {
  visit([`${LIST}/jc-2`, `${LIST}/jc-1`]);
  expect(stepsBackTo(LIST)).toBeNull();
  visit(["/portal", `${LIST}/jc-1`, LIST], 1);
  expect(stepsBackTo(LIST)).toBeNull();
});

test("Says there is none for hidden addresses, a first page or a browser without the API", () => {
  visit([null, `${LIST}/jc-1`]);
  expect(stepsBackTo(LIST)).toBeNull();
  visit([`${LIST}/jc-1`]);
  expect(stepsBackTo(LIST)).toBeNull();
  Object.assign(globalThis, { window: { location: { href: ORIGIN } } });
  expect(stepsBackTo(LIST)).toBeNull();
});
