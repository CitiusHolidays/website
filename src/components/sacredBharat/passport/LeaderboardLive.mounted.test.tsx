import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { fromAny } from "@total-typescript/shoehorn";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import type { Root } from "react-dom/client";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/sacred-bharat/leaderboard",
});
const ME = { displayName: "Asha", isCurrentUser: true, rank: 2, score: 300, templeCount: 3 };
const RAVI = { displayName: "Ravi", isCurrentUser: false, rank: 1, score: 900, templeCount: 9 };
interface Shown {
  entries: (typeof ME)[];
  myRank: typeof ME | null;
}
const EMPTY: Shown = { entries: [RAVI], myRank: null };
const sent: [string, { name?: string }][] = [];
const said: string[] = [];
let refuses = false;
let board = EMPTY;
let root: Root | null = null;

mock.module("./passportClient", () => ({
  holdClient: () => ({
    client: {
      mutation: (reference: Parameters<typeof getFunctionName>[0], args: { name?: string }) => {
        sent.push([getFunctionName(reference), args]);
        return refuses ? Promise.reject(new Error("No line")) : Promise.resolve(null);
      },
      watchQuery: () => ({ localQueryResult: () => board, onUpdate: () => () => undefined }),
    },
    letGo: () => undefined,
  }),
}));
mock.module("./passport", () => ({ usePassport: () => ({ isAccount: true }) }));
mock.module("./sessionCheck", () => ({
  useSessionCheck: () => ({ hasFailed: false, userId: "asha" }),
}));
mock.module("./said", () => ({ say: (title: string) => said.push(title) }));

beforeAll(() => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    window: dom.window,
  });
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  sent.length = 0;
  said.length = 0;
  refuses = false;
});
afterAll(() => dom.window.close());

async function open(shown: Shown) {
  board = shown;
  // Loaded now: React looks for the document when it loads.
  const [{ createRoot }, { default: LeaderboardLive }] = await Promise.all([
    import("react-dom/client"),
    import("./LeaderboardLive"),
  ]);
  const place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
  await act(() => Promise.resolve(root?.render(<LeaderboardLive />)));
  return {
    press: (name: string) =>
      act(() => {
        [...place.querySelectorAll("button")].find((each) => each.textContent === name)?.click();
        return Promise.resolve();
      }),
    type: (name: string) =>
      act(() => {
        const field = fromAny<HTMLInputElement, Element | null>(place.querySelector("input"));
        const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
        set?.call(field, name);
        field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      }),
    words: () => place.textContent ?? "",
  };
}

test("a name that cannot be shown is explained, and a good one joins", async () => {
  const page = await open(EMPTY);
  await page.type("call 9876543210");
  await page.press("Join");
  expect(page.words()).toContain("Leave out phone numbers, email addresses and links.");
  expect(sent).toEqual([]);
  await page.type("Asha");
  await page.press("Join");
  expect(sent).toEqual([["sacredBharat:joinLeaderboard", { name: "Asha" }]]);
  expect(said).toEqual(["You are on the leaderboard"]);
});

test("a name that was not saved is said, and nothing claims otherwise", async () => {
  const page = await open({ entries: [], myRank: null });
  refuses = true;
  await page.type("Asha");
  await page.press("Join");
  expect(page.words()).toContain("That was not saved. Please try again.");
  expect(said).toEqual([]);
});

test("a member sees their own row, takes another name, and leaves", async () => {
  const page = await open({ entries: [RAVI, ME], myRank: ME });
  expect(page.words()).toContain("Asha, you are number 2");
  expect(page.words()).toContain("300 points from 3 places.");
  expect(page.words()).toContain("Asha (you)");
  await page.press("Change name");
  await page.type("Asha R");
  await page.press("Save name");
  refuses = true;
  await page.press("Leave the leaderboard");
  expect(page.words()).toContain("You are still on the leaderboard.");
  refuses = false;
  await page.press("Leave the leaderboard");
  expect(sent).toEqual([
    ["sacredBharat:joinLeaderboard", { name: "Asha R" }],
    ["sacredBharat:leaveLeaderboard", {}],
    ["sacredBharat:leaveLeaderboard", {}],
  ]);
  expect(said).toEqual(["You are on the leaderboard", "You left the leaderboard"]);
});
