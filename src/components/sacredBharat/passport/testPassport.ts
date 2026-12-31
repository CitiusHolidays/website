import {
  mergePlanned,
  mergeVisits,
  type PassportDraft,
  type PassportVisit,
  type PlannedItem,
  plannedKey,
} from "@/lib/sacredBharat/passportDraft";
import { createPassportStore, type PassportAccount, type PassportStore } from "./passportStore";
import type { Seen, WaitingChange } from "./waiting";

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

/** The browser's storage, shared by every tab and kept over a reload. Full, it can only shrink. */
export function createShelf() {
  let kept = nothing();
  const waiting = new Map<string, readonly WaitingChange[]>();
  const state = { isFull: false };
  const checkRoom = (before: string, after: string) => {
    if (state.isFull && after.length > before.length) {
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
      const next = {
        visits: mergeVisits(draft.visits, NOW),
        wishlist: mergePlanned(draft.wishlist),
      };
      checkRoom(JSON.stringify(kept), JSON.stringify(next));
      kept = next;
    },
    writeWaiting(owner: string, changes: readonly WaitingChange[]) {
      const next = changes.filter(({ kind }) => kind !== "clear");
      checkRoom(JSON.stringify(waiting.get(owner) ?? []), JSON.stringify(next));
      waiting.set(owner, next);
    },
  });
}

/** One saved thing, with when it was saved and by which change, as the server keeps it. */
interface Row {
  /** When somebody chose the date, or to have none, and with which change. */
  datedAt: number;
  datedBy: string;
  savedAt: number;
  savedBy: string;
}
interface Account {
  plans: (Row & { item: PlannedItem })[];
  visits: (Row & PassportVisit)[];
}

function saveIn({ plans, visits }: Account, change: WaitingChange, savedAt: number): Account {
  const isNewer = isSpared(change.seen);
  /** A late change does not take over what was saved after it was made. */
  const stamp = (known?: Row) =>
    known && isNewer(known)
      ? { savedAt: known.savedAt, savedBy: known.savedBy }
      : { savedAt, savedBy: change.id };
  const dated = { datedAt: savedAt, datedBy: change.id };
  const hasNewerDate = ({ datedAt, datedBy }: Row) =>
    isNewer({ savedAt: datedAt, savedBy: datedBy });
  const others = (id: string) => visits.filter(({ templeId }) => templeId !== id);
  switch (change.kind) {
    case "clear":
      return {
        plans: plans.filter(isNewer),
        visits: visits.filter(isNewer),
      };
    case "mark": {
      const { templeId, visitedOn } = change;
      const known = visits.find((row) => row.templeId === templeId);
      const choosesDate = visitedOn !== undefined && !(known && hasNewerDate(known));
      const visit = {
        templeId,
        ...stamp(known),
        ...(choosesDate
          ? { ...dated, visitedOn: visitedOn ?? undefined }
          : { ...datingOf(known), visitedOn: known?.visitedOn }),
      };
      return { plans, visits: [...others(templeId), visit] };
    }
    case "merge": {
      const joined = mergeVisits([...visits, ...change.draft.visits], NOW);
      const sent = new Set(change.draft.visits.map(({ templeId }) => templeId));
      const isNew = (item: PlannedItem) =>
        !plans.some((plan) => plannedKey(plan.item) === plannedKey(item));
      return {
        plans: [
          ...plans,
          ...mergePlanned(change.draft.wishlist)
            .filter(isNew)
            .map((item) => ({ item, ...stamp(), ...datingOf() })),
        ],
        visits: joined.map((visit) => {
          const known = visits.find(({ templeId }) => templeId === visit.templeId);
          if (known && !sent.has(visit.templeId)) {
            return known;
          }
          const row = { templeId: visit.templeId, ...stamp(known) };
          return (known && hasNewerDate(known)) || known?.visitedOn === visit.visitedOn
            ? { ...row, ...datingOf(known), visitedOn: known?.visitedOn }
            : { ...row, ...dated, visitedOn: visit.visitedOn };
        }),
      };
    }
    case "plan": {
      const isIt = ({ item }: { item: PlannedItem }) =>
        plannedKey(item) === plannedKey(change.item);
      if (change.planned) {
        return plans.some(isIt)
          ? { plans, visits }
          : { plans: [...plans, { item: change.item, ...stamp(), ...datingOf() }], visits };
      }
      return { plans: plans.filter((plan) => !isIt(plan) || isNewer(plan)), visits };
    }
    default: {
      return {
        plans,
        visits: visits.filter((visit) => visit.templeId !== change.templeId || isNewer(visit)),
      };
    }
  }
}
const datingOf = (row?: Row) => ({ datedAt: row?.datedAt ?? 0, datedBy: row?.datedBy ?? "" });
const isSpared =
  ({ changes, version }: Seen) =>
  ({ savedAt, savedBy }: Pick<Row, "savedAt" | "savedBy">) =>
    savedAt > version && !changes.includes(savedBy);

/** Everybody's accounts. On a slow line it answers when the test says so, in the order it was asked. */
export function createServer() {
  const accounts = new Map<string, Account>();
  const server = { isSlow: false, refuses: false };
  let clock = 0;
  let lines: { hear: () => void; owner: string; store: PassportStore; unanswered: number }[] = [];
  let asked: { answer: () => void; save: () => void; store: PassportStore }[] = [];

  const accountOf = (owner: string) => accounts.get(owner) ?? { plans: [], visits: [] };
  const savedOf = (owner: string): PassportDraft => ({
    visits: accountOf(owner).visits.map(({ templeId, visitedOn }) =>
      visitedOn ? { templeId, visitedOn } : { templeId }
    ),
    wishlist: accountOf(owner).plans.map(({ item }) => item),
  });
  const versionOf = (owner: string) => {
    const { plans, visits } = accountOf(owner);
    return Math.max(0, ...[...plans, ...visits].map(({ savedAt }) => savedAt));
  };
  /** Every page of this person hears of a change, except over a line that is still stuck. */
  const tell = (owner: string) => {
    for (const line of lines) {
      if (line.owner === owner && line.unanswered === 0) {
        line.hear();
      }
    }
  };
  const hangUp = (store: PassportStore) => {
    lines = lines.filter((line) => line.store !== store);
  };

  return Object.assign(server, {
    /** The page closes. Only the first few of the changes on their way reach the server. */
    closePage(store: PassportStore, arrived = 0) {
      hangUp(store);
      const own = asked.filter((entry) => entry.store === store);
      asked = asked.filter((entry) => entry.store !== store);
      for (const { save } of own.slice(0, arrived)) {
        save();
      }
    },
    /** The slow line answers everything it still holds. */
    async deliver() {
      const answers = asked;
      asked = [];
      for (const { answer, save } of answers) {
        save();
        answer();
      }
      await settle();
    },
    saved: savedOf,
    signIn(store: PassportStore, owner: string) {
      const line = {
        hear: () => store.accountArrived(account, { ...savedOf(owner), version: versionOf(owner) }),
        owner,
        store,
        unanswered: 0,
      };
      const account: PassportAccount = {
        async save(change) {
          const { refuses } = server;
          const save = () => {
            if (!refuses) {
              clock += 1;
              accounts.set(owner, saveIn(accountOf(owner), change, clock));
              tell(owner);
            }
          };
          if (server.isSlow) {
            line.unanswered += 1;
            await new Promise<void>((answer) => {
              asked.push({ answer, save, store });
            });
            line.unanswered -= 1;
          } else {
            await Promise.resolve();
            save();
          }
          if (lines.includes(line)) {
            line.hear();
          }
          if (refuses) {
            throw new Error("refused");
          }
        },
      };
      hangUp(store);
      lines.push(line);
      store.sessionChanged({ isKnown: true, owner });
      line.hear();
    },
    signOut(store: PassportStore) {
      hangUp(store);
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
