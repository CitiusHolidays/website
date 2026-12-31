import {
  mergePlanned,
  mergeVisits,
  type PassportDraft,
  type PlannedItem,
  plannedKey,
} from "@/lib/sacredBharat/passportDraft";
import { createPassportStore, type PassportAccount, type PassportStore } from "./passportStore";
import type { WaitingChange } from "./waiting";

/** A browser and a server that behave like the real ones, for the tests of the passport. */

const NOW = Date.parse("2026-12-31T05:00:00Z");
export const temple = (itemId: string): PlannedItem => ({ itemId, itemType: "temple" });
export const inOrder = (ids: Iterable<string>) =>
  [...ids].sort((one, other) => one.localeCompare(other));
export const datesOf = ({ visits }: Pick<PassportDraft, "visits">) =>
  Object.fromEntries(visits.map(({ templeId, visitedOn }) => [templeId, visitedOn ?? ""]));
export const plansOf = (items: readonly PlannedItem[]) => inOrder(items.map(plannedKey));
export const shownIn = (store: PassportStore) => datesOf({ visits: [...store.snapshot().visits] });
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const nothing = (): PassportDraft => ({ visits: [], wishlist: [] });

/** The browser's storage, shared by every tab and kept over a reload. */
export function createShelf() {
  let kept = nothing();
  const waiting = new Map<string, readonly WaitingChange[]>();
  const state = { isFull: false };
  const checkRoom = () => {
    if (state.isFull) {
      throw new Error("QuotaExceededError");
    }
  };
  return Object.assign(state, {
    forget(saved: PassportDraft) {
      const gone = new Set(saved.visits.map((visit) => JSON.stringify(visit)));
      const plans = new Set(saved.wishlist.map(plannedKey));
      kept = {
        visits: kept.visits.filter((visit) => !gone.has(JSON.stringify(visit))),
        wishlist: kept.wishlist.filter((item) => !plans.has(plannedKey(item))),
      };
    },
    read: () => kept,
    readWaiting: (owner: string) => [...(waiting.get(owner) ?? [])],
    write(draft: PassportDraft) {
      checkRoom();
      kept = {
        visits: mergeVisits(draft.visits, NOW),
        wishlist: mergePlanned(draft.wishlist),
      };
    },
    writeWaiting(owner: string, changes: readonly WaitingChange[]) {
      checkRoom();
      waiting.set(owner, changes);
    },
  });
}

/** Everybody's accounts. On a slow line it answers when the test says so, in the order it was asked. */
export function createServer() {
  const passports = new Map<string, PassportDraft>();
  const server = { isSlow: false, refuses: false };
  const savedOf = (owner: string) => passports.get(owner) ?? nothing();
  let tell: () => void = () => undefined;
  let asked: { answer: () => void; change: () => void }[] = [];

  const accountOf = (owner: string): PassportAccount => {
    const request = async (change: (from: PassportDraft) => PassportDraft) => {
      const { refuses } = server;
      const save = () => {
        if (!refuses) {
          passports.set(owner, change(savedOf(owner)));
        }
      };
      if (server.isSlow) {
        await new Promise<void>((answer) => {
          asked.push({ answer, change: save });
        });
      } else {
        await Promise.resolve();
        save();
      }
      if (refuses) {
        throw new Error("refused");
      }
      tell();
    };
    const without = (from: PassportDraft, id: string) =>
      from.visits.filter(({ templeId }) => templeId !== id);
    return {
      clear: () => request(nothing),
      mark: (templeId, visitedOn) =>
        request((from) => {
          const known = from.visits.find((entry) => entry.templeId === templeId);
          const date = visitedOn === undefined ? known?.visitedOn : (visitedOn ?? undefined);
          const visit = date ? { templeId, visitedOn: date } : { templeId };
          return { ...from, visits: [...without(from, templeId), visit] };
        }),
      merge: (draft) =>
        request((from) => ({
          visits: mergeVisits([...from.visits, ...draft.visits], NOW),
          wishlist: mergePlanned([...from.wishlist, ...draft.wishlist]),
        })),
      plan: (item, planned) =>
        request((from) => {
          const others = from.wishlist.filter((known) => plannedKey(known) !== plannedKey(item));
          return { ...from, wishlist: planned ? [...others, item] : others };
        }),
      unmark: (templeId) => request((from) => ({ ...from, visits: without(from, templeId) })),
    };
  };

  return Object.assign(server, {
    /** The page closes. Only the first few of the changes on their way reach the server. */
    closePage(arrived = 0) {
      tell = () => undefined;
      for (const { change } of asked.slice(0, arrived)) {
        change();
      }
      asked = [];
    },
    /** The slow line answers everything it still holds. */
    async deliver() {
      const answers = asked;
      asked = [];
      for (const { answer, change } of answers) {
        change();
        answer();
      }
      await settle();
    },
    saved: savedOf,
    signIn(store: PassportStore, owner: string) {
      const account = accountOf(owner);
      store.sessionChanged({ isKnown: true, owner });
      tell = () => store.accountArrived(account, savedOf(owner));
      tell();
    },
    signOut(store: PassportStore) {
      tell = () => undefined;
      store.accountLeft();
      store.sessionChanged({ isKnown: true });
    },
  });
}

/** A new page in this browser, before we know who is signed in. */
export function openPage(shelf: ReturnType<typeof createShelf>) {
  const store = createPassportStore(shelf);
  store.shelfChanged();
  return store;
}

export function openTab(shelf: ReturnType<typeof createShelf>) {
  const store = openPage(shelf);
  store.sessionChanged({ isKnown: true });
  return store;
}
