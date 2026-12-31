import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { fromAny } from "@total-typescript/shoehorn";
import { JSDOM } from "jsdom";
import { clearGuestDraft, readGuestDraft, writeGuestDraft } from "./guestStorage";

const KEY = "citius-sacred-bharat-draft";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/sacred-bharat",
});
const store = dom.window.localStorage;

beforeAll(() => {
  globalThis.window = fromAny(dom.window);
});
beforeEach(() => store.clear());
afterAll(() => dom.window.close());

describe("Sacred Bharat Guest Storage", () => {
  test("Canonicalizes and deduplicates visit and wishlist aliases", () => {
    writeGuestDraft({
      visits: [{ templeId: "rameswaram" }, { templeId: "ramanathaswamy", visitedOn: "2024-05" }],
      wishlist: [
        { itemId: "varanasi", itemType: "temple" },
        { itemId: "kashi-vishwanath", itemType: "temple" },
      ],
    });

    expect(readGuestDraft()).toEqual({
      visits: [{ templeId: "ramanathaswamy", visitedOn: "2024-05" }],
      wishlist: [{ itemId: "kashi-vishwanath", itemType: "temple" }],
    });
  });

  test("Reads a draft saved by the first tracker, whose visits were bare ids", () => {
    store.setItem(
      KEY,
      JSON.stringify({
        templeIds: ["ujjain", "mahakaleshwar", "kedarnath", "not-a-temple"],
        wishlist: [{ itemId: "shiva-trail", itemType: "trail" }],
      })
    );
    expect(readGuestDraft()).toEqual({
      visits: [{ templeId: "mahakaleshwar" }, { templeId: "kedarnath" }],
      wishlist: [{ itemId: "shiva-trail", itemType: "trail" }],
    });
  });

  test("Preserves valid wishlist-only drafts and rejects malformed items", () => {
    store.setItem(
      KEY,
      JSON.stringify({
        visits: [7, null, { visitedOn: "2024" }, { templeId: "udupi", visitedOn: "last week" }],
        wishlist: [
          { itemId: "shiva-trail", itemType: "trail" },
          { itemId: "", itemType: "trail" },
          { itemId: "kedarnath", itemType: "unknown" },
          "kedarnath",
        ],
      })
    );
    expect(readGuestDraft()).toEqual({
      visits: [{ templeId: "udupi" }],
      wishlist: [{ itemId: "shiva-trail", itemType: "trail" }],
    });
    for (const broken of ["not json", "null", "[]", "3"]) {
      store.setItem(KEY, broken);
      expect(readGuestDraft()).toEqual({ visits: [], wishlist: [] });
    }
  });

  test("Clearing after a merge keeps what another tab added or dated meanwhile", () => {
    const merged = {
      visits: [{ templeId: "kedarnath" }, { templeId: "udupi" }],
      wishlist: [{ itemId: "char-dham", itemType: "trail" as const }],
    };
    writeGuestDraft({
      visits: [
        { templeId: "kedarnath" },
        { templeId: "udupi", visitedOn: "2023" },
        { templeId: "somnath" },
      ],
      wishlist: merged.wishlist,
    });
    clearGuestDraft(merged);
    expect(readGuestDraft()).toEqual({
      visits: [{ templeId: "udupi", visitedOn: "2023" }, { templeId: "somnath" }],
      wishlist: [],
    });
    clearGuestDraft();
    expect(store.getItem(KEY)).toBeNull();
  });
});
