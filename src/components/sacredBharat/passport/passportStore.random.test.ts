import { expect, test } from "bun:test";
import { SITES } from "@/data/sacredBharat/sites";
import { mergePlanned, mergeVisits, type PassportDraft } from "@/lib/sacredBharat/passportDraft";
import { scorePassport } from "@/lib/sacredBharat/scoring";
import { forRandomCases, type RandomCase } from "../../../../test-helpers/randomCases";
import type { PassportStore } from "./passportStore";
import { viewOf } from "./places";
import {
  createServer,
  createShelf,
  datesOf,
  inOrder,
  openTab,
  plansOf,
  settle,
  temple,
} from "./testPassport";

const places = SITES.slice(0, 7).map(({ id }) => id);

type Fate = "lost" | "lost, but it arrived" | "refused" | "saved";

/** One change to one place. No `date` means the visit is gone, and so on for a plan. */
interface Change {
  date?: string | null;
  id: string;
  isRefused: boolean;
  isWished?: boolean;
}

function apply(to: PassportDraft, { date, id, isWished }: Change): PassportDraft {
  if (isWished !== undefined) {
    const others = to.wishlist.filter(({ itemId }) => itemId !== id);
    return { ...to, wishlist: isWished ? [...others, temple(id)] : others };
  }
  const others = to.visits.filter(({ templeId }) => templeId !== id);
  const visit = date ? { templeId: id, visitedOn: date } : { templeId: id };
  return { ...to, visits: date === undefined ? others : [...others, visit] };
}

/** What should be true, in the plainest form: what the account holds, and what only this device does. */
function createTruth() {
  const nothing = (): PassportDraft => ({ visits: [], wishlist: [] });
  let account = nothing();
  let device = nothing();
  let waiting: (Change & { isOver?: boolean })[] = [];
  const isSameThing = (one: Change, other: Change) =>
    one.id === other.id && (one.isWished === undefined) === (other.isWished === undefined);
  const both = (): PassportDraft => ({
    visits: mergeVisits([...account.visits, ...device.visits], Date.now()),
    wishlist: mergePlanned([...account.wishlist, ...device.wishlist]),
  });
  return {
    account: () => account,
    /** The account answers everything on its way, or the page closes before it does. */
    answer(fateOf: (change: Change) => Fate) {
      for (const change of waiting) {
        const fate = fateOf(change);
        if (fate === "saved" || (fate === "lost, but it arrived" && !change.isRefused)) {
          account = apply(account, change);
        }
        if (fate === "saved" && !change.isOver) {
          const gone = change.isWished === undefined ? { date: undefined } : { isWished: false };
          device = apply(device, { ...change, ...gone });
        } else if (fate !== "refused" && !change.isOver) {
          // Nobody heard the answer, so what the pilgrim asked for waits on the device.
          device = apply(device, change);
        }
      }
      waiting = [];
    },
    both,
    changeAsGuest(change: Change) {
      device = apply(device, change);
      waiting = waiting.map((sent) =>
        isSameThing(sent, change) ? { ...sent, isOver: true } : sent
      );
    },
    device: () => device,
    merge() {
      account = both();
      device = nothing();
    },
    send(change: Change) {
      waiting.push(change);
    },
  };
}

/** The same thing in a form that does not depend on the order of the places. */
const plain = ({ visits, wishlist }: PassportDraft) => ({
  dates: datesOf({ visits }),
  plans: plansOf(wishlist),
});

function expectAgreement(store: PassportStore, truth: PassportDraft) {
  const { planned, visits } = store.snapshot();
  const visited = truth.visits.map(({ templeId }) => templeId);
  const wished = truth.wishlist.map(({ itemId }) => itemId);
  const view = viewOf(store.snapshot());
  expect(plain({ visits: [...visits], wishlist: [...planned] })).toEqual(plain(truth));
  expect(inOrder(view.visitedIds)).toEqual(inOrder(visited));
  expect(inOrder(view.wishIds)).toEqual(inOrder(wished.filter((id) => !visited.includes(id))));
  expect(scorePassport(view.visitedIds).placeCount).toBe(visited.length);
}

/** One pilgrim, with a browser, an account, and the truth to hold them against. */
function createPilgrim({ chance, note, pick }: RandomCase) {
  const [shelf, server, truth] = [createShelf(), createServer(), createTruth()];
  let store = openTab(shelf);
  let isSignedIn = false;

  const check = () => {
    expect(plain(shelf.read())).toEqual(plain(truth.device()));
    expect(plain(server.saved())).toEqual(plain(truth.account()));
    expectAgreement(store, isSignedIn ? truth.both() : truth.device());
  };
  const hearAnswers = async () => {
    await server.deliver();
    truth.answer(({ isRefused }) => (isRefused ? "refused" : "saved"));
    check();
  };
  const attach = async (isMergeRefused: boolean) => {
    server.refuses = isMergeRefused;
    server.attach(store);
    isSignedIn = true;
    await settle();
    if (!isMergeRefused) {
      truth.merge();
    }
    check();
  };

  const signIn = async (isMergeRefused = chance(2)) => {
    if (!isSignedIn) {
      await hearAnswers();
      note(isMergeRefused ? "sign in, the merge fails" : "sign in");
      await attach(isMergeRefused);
    }
  };
  const signOut = () => {
    if (isSignedIn) {
      note("sign out");
      server.signOut(store);
      isSignedIn = false;
    }
  };
  const reload = async () => {
    const hasArrived = chance(2);
    const isMergeRefused = chance(2);
    note(`reload, waiting changes ${hasArrived ? "arrived" : "lost"}`);
    server.isSlow = false;
    server.closePage(hasArrived);
    truth.answer(() => (hasArrived ? "lost, but it arrived" : "lost"));
    store = openTab(shelf);
    if (isSignedIn) {
      note(isMergeRefused ? "the merge fails" : "the merge works");
      await attach(isMergeRefused);
    }
  };
  const retryMerge = async () => {
    if (isSignedIn) {
      await hearAnswers();
      note("try the merge again");
      server.refuses = false;
      store.retryMerge();
      await settle();
      truth.merge();
      check();
    }
  };

  const change = () => {
    const id = pick(places);
    const isRefused = isSignedIn && chance(3);
    server.refuses = isRefused;
    server.isSlow = isSignedIn;
    const tell = isSignedIn ? truth.send : truth.changeAsGuest;
    const move = pick(["mark", "mark", "mark", "unmark", "wish", "unwish", "clear"] as const);
    note(`${move} ${id}${isRefused ? ", refused" : ""}`);
    if (move === "mark") {
      const date = pick(["2015", "2019", "2021-03", null]);
      store.mark(id, date);
      tell({ date, id, isRefused });
    } else if (move === "unmark") {
      store.unmark(id);
      tell({ id, isRefused });
    } else if (move === "clear") {
      store.clear();
      for (const each of places) {
        tell({ id: each, isRefused });
        tell({ id: each, isRefused, isWished: false });
      }
    } else {
      store.plan([temple(id)], move === "wish");
      tell({ id, isRefused, isWished: move === "wish" });
    }
  };

  return { change, hearAnswers, reload, retryMerge, signIn, signOut };
}

test("Any mix of changes, refusals, failed merges, lost answers and sign-outs loses nothing", async () => {
  await forRandomCases(400, async (random) => {
    const pilgrim = createPilgrim(random);
    for (let step = random.int(5, 50); step > 0; step -= 1) {
      const move = random.pick([
        "change",
        "change",
        "change",
        "change",
        "hearAnswers",
        "reload",
        "retryMerge",
        "signIn",
        "signOut",
      ] as const);
      // biome-ignore lint/performance/noAwaitInLoops: the steps of one pilgrim follow each other.
      await pilgrim[move]();
    }
    // Whatever went wrong on the way, one sign-in that works brings everything together.
    pilgrim.signOut();
    await pilgrim.signIn(false);
  });
});
