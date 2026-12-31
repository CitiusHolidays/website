import { describe, expect, test } from "bun:test";
import { SITES } from "@/data/sacredBharat/sites";
import {
  mergePlanned,
  mergeVisits,
  type PassportDraft,
  type PlannedItem,
  plannedKey,
} from "@/lib/sacredBharat/passportDraft";
import { scorePassport } from "@/lib/sacredBharat/scoring";
import { forRandomCases } from "../../../../test-helpers/randomCases";
import { createPassportStore, type PassportAccount, type PassportStore } from "./passportStore";
import { viewOf } from "./places";

const NOW = Date.parse("2026-12-31T05:00:00Z");
const temple = (itemId: string): PlannedItem => ({ itemId, itemType: "temple" });
const inOrder = (ids: Iterable<string>) => [...ids].sort((one, other) => one.localeCompare(other));
const datesOf = ({ visits }: Pick<PassportDraft, "visits">) =>
  Object.fromEntries(visits.map(({ templeId, visitedOn }) => [templeId, visitedOn ?? ""]));
const plansOf = (items: readonly PlannedItem[]) => inOrder(items.map(plannedKey));

/** The browser's storage, shared by every tab and kept over a reload. */
function createShelf() {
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
function createServer() {
  let saved: PassportDraft = { visits: [], wishlist: [] };
  let waiting: { change: (from: PassportDraft) => PassportDraft }[] = [];
  let tell: (passport: PassportDraft) => void = () => undefined;
  const server = { answer: () => Promise.resolve(), refuses: false };
  const publish = () => tell(waiting.reduce((passport, { change }) => change(passport), saved));
  const request = async (change: (from: PassportDraft) => PassportDraft, showsAtOnce = true) => {
    const entry = { change: showsAtOnce ? change : (from: PassportDraft) => from };
    const { refuses } = server;
    waiting = [...waiting, entry];
    publish();
    await server.answer();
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
    saved: () => saved,
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function openTab(shelf: ReturnType<typeof createShelf>) {
  const store = createPassportStore(shelf);
  store.shelfChanged();
  store.sessionChanged({ isKnown: true, isSignedIn: false });
  return store;
}

describe("A guest's passport", () => {
  test("Is not shown as empty before we know whether someone is signed in", () => {
    const store = createPassportStore(createShelf());
    expect(store.snapshot().isOpen).toBe(false);
    store.shelfChanged();
    expect(store.snapshot().isOpen).toBe(false);
    store.sessionChanged({ isKnown: true, isSignedIn: false });
    expect(store.snapshot().isOpen).toBe(true);
  });

  test("Comes back after a reload with its dates, and keeps what another tab added", () => {
    const shelf = createShelf();
    const [first, second] = [openTab(shelf), openTab(shelf)];
    first.mark("kedarnath", "2024");
    second.mark("somnath");
    first.plan([temple("udupi")], true);
    first.mark("kedarnath", "2024-05");
    const reloaded = openTab(shelf).snapshot();
    expect(datesOf({ visits: [...reloaded.visits] })).toEqual({
      kedarnath: "2024-05",
      somnath: "",
    });
    expect(plansOf(reloaded.planned)).toEqual(["temple:udupi"]);
  });

  test("Says so when the browser keeps nothing, and still plays", () => {
    const shelf = createShelf();
    shelf.isFull = true;
    const store = openTab(shelf);
    store.mark("kedarnath");
    store.mark("somnath");
    expect(store.snapshot().notice?.kind).toBe("not-kept");
    expect(store.snapshot().visits).toHaveLength(2);
    shelf.isFull = false;
    store.mark("konark");
    expect(store.snapshot().notice).toBeNull();
    expect(shelf.read().visits).toHaveLength(3);
  });
});

describe("An account's passport", () => {
  test("Takes the guest's passport once, and offers another try when that fails", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("kedarnath", "2024");
    store.plan([temple("udupi")], true);
    server.refuses = true;
    server.attach(store);
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merge-failed");
    expect(store.snapshot().visits).toHaveLength(1);
    expect(shelf.read().visits).toHaveLength(1);

    server.refuses = false;
    store.retryMerge();
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merged");
    expect(datesOf(server.saved())).toEqual({ kedarnath: "2024" });
    expect(shelf.read()).toEqual({ visits: [], wishlist: [] });
    expect(store.snapshot().visits).toHaveLength(1);
  });

  test("Shows a mark at once and takes it back with a message when it is refused", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.attach(store);
    server.refuses = true;
    const answer = store.mark("kedarnath");
    expect(store.snapshot().visits).toHaveLength(1);
    expect(await answer).toBe(false);
    expect(store.snapshot()).toMatchObject({ notice: { kind: "refused" }, visits: [] });
    expect(shelf.read().visits).toEqual([]);
  });

  test("Keeps a mark the server never answered for the next visit", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.attach(store);
    server.answer = () => new Promise(() => undefined);
    store.mark("kedarnath", "2024");
    expect(server.saved().visits).toEqual([]);

    server.answer = () => Promise.resolve();
    const reloaded = openTab(shelf);
    server.attach(reloaded);
    await settle();
    expect(datesOf(server.saved())).toEqual({ kedarnath: "2024" });
    expect(reloaded.snapshot().visits).toHaveLength(1);
  });
});

describe("Any mix of marks, undos, reloads, refusals and sign-ins", () => {
  const places = SITES.slice(0, 9).map(({ id }) => id);

  test("Leaves the lamps, the points and what is saved in agreement", async () => {
    await forRandomCases(60, async ({ chance, int, note, pick }) => {
      const [shelf, server] = [createShelf(), createServer()];
      let store = openTab(shelf);
      let isSignedIn = false;
      const visited = new Set<string>();
      const wished = new Set<string>();

      const reload = async (signsIn: boolean) => {
        await settle();
        server.refuses = false;
        store = openTab(shelf);
        isSignedIn ||= signsIn;
        if (isSignedIn) {
          server.attach(store);
        }
      };
      const play = (id: string, isRefused: boolean) => {
        const change = (set: Set<string>, adds: boolean) => {
          if (!isRefused) {
            set[adds ? "add" : "delete"](id);
          }
        };
        const move = pick(["mark", "mark", "unmark", "wish", "unwish"] as const);
        note(`${move} ${id}${isRefused ? ", refused" : ""}`);
        if (move === "mark") {
          store.mark(id, pick([undefined, "2019", "2021-03", null]));
          change(visited, true);
        } else if (move === "unmark") {
          store.unmark(id);
          change(visited, false);
        } else {
          store.plan([temple(id)], move === "wish");
          change(wished, move === "wish");
        }
      };

      for (let step = int(5, 60); step > 0; step -= 1) {
        if (chance(6)) {
          const signsIn = chance(2);
          note(signsIn ? "sign in" : "reload");
          // biome-ignore lint/performance/noAwaitInLoops: the steps of one player follow each other.
          await reload(signsIn);
        }
        server.refuses = isSignedIn && chance(6);
        play(pick(places), server.refuses);
        if (server.refuses || chance(3)) {
          await settle();
        }
      }
      server.refuses = false;
      await settle();

      const { planned, visits } = store.snapshot();
      const view = viewOf(store.snapshot());
      expect(inOrder(view.visitedIds)).toEqual(inOrder(visited));
      expect(visits).toHaveLength(visited.size);
      expect(plansOf(planned)).toEqual(inOrder([...wished].map((id) => `temple:${id}`)));
      expect(inOrder(view.wishIds)).toEqual(inOrder([...wished].filter((id) => !visited.has(id))));
      expect(scorePassport(view.visitedIds).placeCount).toBe(visited.size);
      const kept = isSignedIn ? server.saved() : shelf.read();
      expect(datesOf(kept)).toEqual(datesOf({ visits: [...visits] }));
      expect(shelf.read().visits).toHaveLength(isSignedIn ? 0 : visited.size);
    });
  });
});
