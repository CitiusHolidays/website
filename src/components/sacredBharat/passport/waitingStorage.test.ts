import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import type { WaitingChange } from "./waiting";
import { readWaiting, writeWaiting } from "./waitingStorage";

const KEY = "citius-sacred-bharat-waiting";
const dom = new JSDOM("", { url: "https://citiusholidays.com/" });
const before = globalThis.window;

beforeAll(() => Object.assign(globalThis, { window: dom.window }));
beforeEach(() => dom.window.localStorage.clear());
afterAll(() => {
  Object.assign(globalThis, { window: before });
  dom.window.close();
});

const seen = { changes: ["0"], version: 3 };
const every: WaitingChange[] = [
  {
    draft: {
      visits: [{ templeId: "dwarka", visitedOn: "2015" }, { templeId: "somnath" }],
      wishlist: [{ itemId: "char-dham", itemType: "trail" }],
    },
    id: "1",
    kind: "merge",
    seen,
  },
  { id: "2", kind: "mark", seen, templeId: "konark" },
  { id: "3", kind: "mark", seen, templeId: "konark", visitedOn: null },
  { id: "4", kind: "mark", seen, templeId: "konark", visitedOn: "2020" },
  { id: "5", kind: "unmark", seen: { changes: ["2", "3"], version: 42.5 }, templeId: "konark" },
  {
    id: "6",
    item: { itemId: "udupi", itemType: "temple" },
    kind: "plan",
    planned: false,
    seen: { changes: [], version: 7 },
  },
];

test("Every kind of change comes back as it was, for its own person only", () => {
  writeWaiting("asha", every);
  writeWaiting("ravi", [every[1], { id: "8", kind: "clear", seen: { changes: [], version: 1 } }]);
  expect(readWaiting("asha")).toEqual(every);
  // "Start again" is never kept for a later visit.
  expect(readWaiting("ravi")).toEqual([every[1]]);
  expect(readWaiting("meera")).toEqual([]);
});

test("Nothing stays in the browser once nothing waits", () => {
  writeWaiting("asha", every);
  writeWaiting("asha", []);
  expect(dom.window.localStorage.getItem(KEY)).toBeNull();
});

test("Damaged storage counts as nothing waiting, and good changes beside it stay", () => {
  dom.window.localStorage.setItem(KEY, "{broken");
  expect(readWaiting("asha")).toEqual([]);
  dom.window.localStorage.setItem(
    KEY,
    JSON.stringify({
      asha: [null, { id: "1", kind: "fly" }, { id: "2", kind: "clear" }, every[4]],
      ravi: 3,
    })
  );
  expect(readWaiting("asha")).toEqual([every[4]]);
  expect(readWaiting("ravi")).toEqual([]);
});
