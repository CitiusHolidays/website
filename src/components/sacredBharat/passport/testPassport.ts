import {
  mergePlanned,
  mergeVisits,
  type PassportDraft,
  type PlannedItem,
  plannedKey,
} from "@/lib/sacredBharat/passportDraft";
import { createPassportStore, type PassportAccount, type PassportStore } from "./passportStore";

/** A browser and an account that behave like the real ones, for the tests of the passport. */

const NOW = Date.parse("2026-12-31T05:00:00Z");
export const temple = (itemId: string): PlannedItem => ({ itemId, itemType: "temple" });
export const inOrder = (ids: Iterable<string>) =>
  [...ids].sort((one, other) => one.localeCompare(other));
export const datesOf = ({ visits }: Pick<PassportDraft, "visits">) =>
  Object.fromEntries(visits.map(({ templeId, visitedOn }) => [templeId, visitedOn ?? ""]));
export const plansOf = (items: readonly PlannedItem[]) => inOrder(items.map(plannedKey));
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The browser's storage, shared by every tab and kept over a reload. */
export function createShelf() {
  let kept: PassportDraft = { visits: [], wishlist: [] };
  const state = { isFull: false };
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
    write(draft: PassportDraft) {
      if (state.isFull) {
        throw new Error("QuotaExceededError");
      }
      kept = {
        visits: mergeVisits(draft.visits, NOW),
        wishlist: mergePlanned(draft.wishlist),
      };
    },
  });
}

/** An account as Convex shows it: a change appears at once, and is taken back if it is refused. */
export function createServer() {
  let saved: PassportDraft = { visits: [], wishlist: [] };
  let waiting: { change: (from: PassportDraft) => PassportDraft }[] = [];
  /** Requests on a slow line, in the order they were sent. */
  let held: { answer: () => void; change: () => void }[] = [];
  let tell: (passport: PassportDraft) => void = () => undefined;
  const server = { isSlow: false, refuses: false };
  const publish = () => tell(waiting.reduce((passport, { change }) => change(passport), saved));
  const request = async (change: (from: PassportDraft) => PassportDraft, showsAtOnce = true) => {
    const entry = { change: showsAtOnce ? change : (from: PassportDraft) => from };
    const { refuses } = server;
    waiting = [...waiting, entry];
    publish();
    if (server.isSlow) {
      await new Promise<void>((answer) => {
        held.push({
          answer,
          change: () => {
            saved = refuses ? saved : change(saved);
          },
        });
      });
    } else {
      await Promise.resolve();
    }
    waiting = waiting.filter((other) => other !== entry);
    if (!refuses) {
      saved = change(saved);
    }
    publish();
    if (refuses) {
      throw new Error("refused");
    }
  };
  const without = (from: PassportDraft, id: string) =>
    from.visits.filter(({ templeId }) => templeId !== id);
  const account: PassportAccount = {
    clear: () => request(() => ({ visits: [], wishlist: [] })),
    mark: (templeId, visitedOn) =>
      request((from) => {
        const known = from.visits.find((entry) => entry.templeId === templeId);
        const date = visitedOn === undefined ? known?.visitedOn : (visitedOn ?? undefined);
        const visit = date ? { templeId, visitedOn: date } : { templeId };
        return { ...from, visits: [...without(from, templeId), visit] };
      }),
    merge: (draft) =>
      request(
        (from) => ({
          visits: mergeVisits([...from.visits, ...draft.visits], NOW),
          wishlist: mergePlanned([...from.wishlist, ...draft.wishlist]),
        }),
        false
      ),
    plan: (item, planned) =>
      request((from) => {
        const others = from.wishlist.filter((known) => plannedKey(known) !== plannedKey(item));
        return { ...from, wishlist: planned ? [...others, item] : others };
      }),
    unmark: (templeId) => request((from) => ({ ...from, visits: without(from, templeId) })),
  };
  return Object.assign(server, {
    attach(store: PassportStore) {
      waiting = [];
      tell = (passport) => store.accountArrived(account, passport);
      tell(saved);
    },
    /** The page closes. Every change that still waits reached the server, or none of them did. */
    closePage(hasArrived: boolean) {
      tell = () => undefined;
      waiting = [];
      if (hasArrived) {
        for (const { change } of held) {
          change();
        }
      }
      held = [];
    },
    /** The slow line answers everything it still holds, in order. */
    async deliver() {
      server.isSlow = false;
      const answers = held;
      held = [];
      for (const { answer } of answers) {
        answer();
      }
      await settle();
    },
    saved: () => saved,
    signOut(store: PassportStore) {
      tell = () => undefined;
      store.accountLeft();
    },
  });
}

export function openTab(shelf: ReturnType<typeof createShelf>) {
  const store = createPassportStore(shelf);
  store.shelfChanged();
  store.sessionChanged({ isKnown: true, isSignedIn: false });
  return store;
}
