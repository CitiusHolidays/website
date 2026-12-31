import { describe, expect, test } from "bun:test";
import {
  combineGuestAndServerProgress,
  mergeGuestProgressDraft,
  shouldStartGuestMerge,
} from "./guestMergeClient";
import type { PassportDraft } from "./passportDraft";

const draft: PassportDraft = {
  visits: [{ templeId: "kedarnath", visitedOn: "2024" }],
  wishlist: [{ itemId: "shiva-trail", itemType: "trail" }],
};

describe("Sacred Bharat Guest Merge Client", () => {
  test("Starts one authenticated merge only after hydration", () => {
    expect(
      shouldStartGuestMerge({
        draft,
        guestHydrated: true,
        isAuthenticated: true,
        mergeStarted: false,
      })
    ).toBe(true);
    expect(
      shouldStartGuestMerge({
        draft,
        guestHydrated: true,
        isAuthenticated: true,
        mergeStarted: true,
      })
    ).toBe(false);
    expect(
      shouldStartGuestMerge({
        draft,
        guestHydrated: false,
        isAuthenticated: true,
        mergeStarted: false,
      })
    ).toBe(false);
  });

  test("Combines cross-device server progress with canonical local aliases", () => {
    const server: PassportDraft = {
      visits: [{ templeId: "ramanathaswamy" }, { templeId: "kedarnath", visitedOn: "2024-05" }],
      wishlist: [{ itemId: "kashi-vishwanath", itemType: "temple" }],
    };
    const guest: PassportDraft = {
      visits: [{ templeId: "rameswaram", visitedOn: "2019" }, ...draft.visits],
      wishlist: [{ itemId: "varanasi", itemType: "temple" }],
    };
    expect(combineGuestAndServerProgress(server, guest)).toEqual({
      visits: [
        { templeId: "ramanathaswamy", visitedOn: "2019" },
        { templeId: "kedarnath", visitedOn: "2024-05" },
      ],
      wishlist: [{ itemId: "kashi-vishwanath", itemType: "temple" }],
    });
  });

  test("Clears the local draft only after durable success", async () => {
    const cleared: PassportDraft[] = [];
    const progress = { visitedTempleIds: ["kedarnath"], wishlist: draft.wishlist };
    const result = await mergeGuestProgressDraft({
      clearDraft: (saved) => cleared.push(saved),
      draft,
      merge: async () => progress,
    });

    expect(result).toEqual({ progress, status: "success" });
    expect(cleared).toEqual([draft]);
  });

  test("Preserves the local draft after an offline failure", async () => {
    let clearCount = 0;
    const result = await mergeGuestProgressDraft({
      clearDraft: () => {
        clearCount += 1;
      },
      draft,
      merge: () => Promise.reject(new Error("private server detail")),
    });

    expect(result).toEqual({ progress: null, status: "error" });
    expect(clearCount).toBe(0);
  });

  test("Does not call the server for an empty draft", async () => {
    let mergeCount = 0;
    const result = await mergeGuestProgressDraft({
      clearDraft: () => undefined,
      draft: { visits: [], wishlist: [] },
      merge: () => {
        mergeCount += 1;
        return Promise.resolve();
      },
    });

    expect(result.status).toBe("empty");
    expect(mergeCount).toBe(0);
  });
});
