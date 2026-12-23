import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { LISTS, pnr, SHARES } from "./recordListCases";
import {
  click,
  closePage,
  closeTestBrowser,
  endPage,
  openListPage,
  openTestBrowser,
  server,
} from "./recordListTestPage";

const SHARE_FILE = /^recordLists\.(.+)\.mounted\.test\.jsx$/;
const byName = (one, other) => one.localeCompare(other);

function openPnrs(search = "") {
  server.pages = { "crm/ticketing:listPnrs": [pnr("p-1"), pnr("p-2", { status: "" })] };
  return openListPage({
    path: "/portal/flights",
    roles: ["Admin"],
    search: `?tab=pnrs${search}`,
    view: "flights",
  });
}

beforeAll(openTestBrowser);
afterAll(closeTestBrowser);
beforeEach(() => {
  server.onCall = () => undefined;
  server.reads = {};
  window.localStorage.clear();
});
afterEach(endPage);

test("Every list is checked in exactly one test file", () => {
  const kinds = LISTS.map(({ kind }) => kind);
  expect(Object.values(SHARES).flat().sort(byName)).toEqual(kinds.sort(byName));
  const files = readdirSync(import.meta.dir)
    .filter((file) => SHARE_FILE.test(file))
    .sort(byName);
  const checked = files.map((file) => {
    const calls = readFileSync(`${import.meta.dir}/${file}`, "utf8").matchAll(
      /^checkLists\("(.+)"\);$/gm
    );
    return { file, shares: [...calls].map(([, share]) => share) };
  });
  expect(checked).toEqual(
    Object.keys(SHARES)
      .sort(byName)
      .map((share) => ({ file: `recordLists.${share}.mounted.test.jsx`, shares: [share] }))
  );
});

test("A test that runs out of time does not take the next one with it", async () => {
  const done = [];
  const tooLong = async () => {
    await openPnrs();
    done.push("opened a page");
    await closePage();
    await openPnrs();
    done.push("opened another");
  };
  tooLong();
  // Its time is up while its page is being drawn, the worst moment.
  while (!document.querySelector("main")) {
    // biome-ignore lint/performance/noAwaitInLoops: each look waits for the one before
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  await endPage();

  const page = await openPnrs();
  await click(page.opener("p-1"));
  expect(page.heading()).toBe("ZXP-1");
  await click(page.button("Next PNR"));
  expect(page.heading()).toBe("ZXP-2");
  expect(document.querySelectorAll("main")).toHaveLength(1);
  expect(done).toEqual([]);
}, 30_000);

test("A PNR shows its state as the flight schedule does", async () => {
  const page = await openPnrs("&open=pnr&id=p-1");
  const badges = () => [...page.drawer().querySelectorAll('[data-slot="portal-badge"]')];
  const meaning = "Partially Issued: 3 of 10 seats issued on PNR ZXP-1";
  expect(badges().map((badge) => badge.textContent)).toEqual([
    "Partially Issued",
    "Partially Issued",
  ]);
  expect(badges().map((badge) => badge.getAttribute("aria-label"))).toEqual([meaning, meaning]);
  await click(page.button("Next PNR"));
  expect(badges()).toEqual([]);
});

test("An external tour manager's login never asks for a tour manager's row", async () => {
  const asked = [];
  server.pages = {};
  server.reads = { "crm/ops:getTourManagerListRow": (args) => asked.push(args) };
  const page = await openListPage({
    access: { externalTourManager: true },
    path: "/portal/visa",
    roles: ["Tour Manager"],
    search: "?open=tourManager&id=tm-1",
    view: "visa",
  });
  expect(page.heading()).toBe("This tour manager is not available");
  expect(asked).toEqual([]);
});
