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
  openPage,
  plansOf,
  temple,
} from "./testPassport";

const places = SITES.slice(0, 7).map(({ id }) => id);
const nothing = (): PassportDraft => ({ visits: [], wishlist: [] });

/** What one person did, for good or still without an answer. A refused change is taken out again. */
interface Deed {
  apply: (to: PassportDraft) => PassportDraft;
  /** The account took it, but the page closed before it heard so. */
  hasArrived?: boolean;
  isJoining: boolean;
  isWaiting: boolean;
}

const visit = (id: string, date: string | null) => (to: PassportDraft) => ({
  ...to,
  visits: [
    ...to.visits.filter(({ templeId }) => templeId !== id),
    date ? { templeId: id, visitedOn: date } : { templeId: id },
  ],
});
const noVisit = (id: string) => (to: PassportDraft) => ({
  ...to,
  visits: to.visits.filter(({ templeId }) => templeId !== id),
});
const plan = (id: string, isWished: boolean) => (to: PassportDraft) => ({
  ...to,
  wishlist: [
    ...to.wishlist.filter(({ itemId }) => itemId !== id),
    ...(isWished ? [temple(id)] : []),
  ],
});
const join = (draft: PassportDraft) => (to: PassportDraft) => ({
  visits: mergeVisits([...to.visits, ...draft.visits], Date.now()),
  wishlist: mergePlanned([...to.wishlist, ...draft.wishlist]),
});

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

/** One browser that two people and a guest take turns at, and what each of them should find. */
function createHousehold({ chance, int, note, pick }: RandomCase) {
  const [shelf, server] = [createShelf(), createServer()];
  const deeds = new Map<string, Deed[]>([
    ["asha", []],
    ["ravi", []],
  ]);
  let guest = nothing();
  let store = openPage(shelf);
  store.sessionChanged({ isKnown: true });
  let person: string | null = null;
  /** What was sent, in order, with the turn at the browser it was sent in. */
  let sent: { deed: Deed; isRefused: boolean; owner: string; turn: number }[] = [];
  let turn = 0;

  const deedsOf = (owner: string) => deeds.get(owner) ?? [];
  const truthOf = (owner: string) =>
    deedsOf(owner).reduce((passport, { apply }) => apply(passport), nothing());
  const check = () => expectAgreement(store, person ? truthOf(person) : guest);

  /** Everything still waiting goes out again when a person's account opens. */
  const open = (owner: string, wantsRefusal: boolean) => {
    // What the account took before, it takes again.
    const isRefused = wantsRefusal && !deedsOf(owner).some(({ hasArrived }) => hasArrived);
    turn += 1;
    person = owner;
    if (guest.visits.length + guest.wishlist.length > 0) {
      deeds.set(owner, [
        ...deedsOf(owner),
        { apply: join(guest), isJoining: true, isWaiting: true },
      ]);
      guest = nothing();
    }
    server.refuses = isRefused;
    server.isSlow = true;
    server.signIn(store, owner);
    for (const deed of deedsOf(owner).filter(({ isWaiting }) => isWaiting)) {
      sent.push({ deed, isRefused, owner, turn });
    }
    check();
  };

  const hearAnswers = async () => {
    note("the answers arrive");
    const answers = sent;
    sent = [];
    await server.deliver();
    for (const { deed, isRefused, owner, turn: sentIn } of answers) {
      if (!isRefused) {
        deed.isWaiting = false;
        deed.hasArrived = false;
      } else if (deed.isWaiting && !deed.isJoining && person === owner && sentIn === turn) {
        deeds.set(
          owner,
          deedsOf(owner).filter((other) => other !== deed)
        );
      }
    }
    check();
  };
  const signOut = () => {
    if (person) {
      note(`${person} signs out`);
      server.signOut(store);
      person = null;
      check();
    }
  };
  const signIn = async (owner = pick(["asha", "asha", "ravi"]), isRefused = chance(3)) => {
    if (!person) {
      note(`${owner} signs in${isRefused ? ", everything is refused" : ""}`);
      open(owner, isRefused);
    }
  };
  const reload = async () => {
    const arrived = int(0, sent.length);
    const isRefused = chance(3);
    note(`reload, ${arrived} of ${sent.length} arrived${isRefused ? ", then refused" : ""}`);
    server.closePage(arrived);
    for (const { deed, isRefused: wasRefused } of sent.slice(0, arrived)) {
      deed.hasArrived ||= !wasRefused;
    }
    sent = [];
    store = openPage(shelf);
    if (person) {
      open(person, isRefused);
    } else {
      store.sessionChanged({ isKnown: true });
      check();
    }
  };
  const retry = async () => {
    if (person) {
      await hearAnswers();
      note("try again");
      const owner = person;
      server.refuses = false;
      store.retryMerge();
      for (const deed of deedsOf(owner).filter(({ isWaiting }) => isWaiting)) {
        sent.push({ deed, isRefused: false, owner, turn });
      }
      check();
    }
  };

  const change = () => {
    const id = pick(places);
    const isRefused = person !== null && chance(3);
    server.refuses = isRefused;
    const move = pick(["mark", "mark", "mark", "unmark", "wish", "unwish", "clear"] as const);
    note(`${move} ${id}${isRefused ? ", refused" : ""}`);
    let apply: Deed["apply"] = nothing;
    if (move === "mark") {
      const date = pick(["2015", "2019", "2021-03", null]);
      apply = visit(id, date);
      store.mark(id, date);
    } else if (move === "unmark") {
      apply = noVisit(id);
      store.unmark(id);
    } else if (move === "clear") {
      store.clear();
    } else {
      apply = plan(id, move === "wish");
      store.plan([temple(id)], move === "wish");
    }
    if (person) {
      const deed: Deed = { apply, isJoining: false, isWaiting: true };
      deeds.set(person, [...deedsOf(person), deed]);
      sent.push({ deed, isRefused, owner: person, turn });
    } else {
      guest = apply(guest);
    }
    check();
  };

  /** Whatever went wrong on the way, one visit on a good line brings everything home. */
  const finish = async (owner: string) => {
    signOut();
    server.closePage();
    sent = [];
    store = openPage(shelf);
    await signIn(owner, false);
    await hearAnswers();
    expect(plain(server.saved(owner))).toEqual(plain(truthOf(owner)));
    expect(shelf.readWaiting(owner)).toEqual([]);
    expect(shelf.read()).toEqual(nothing());
  };

  return { change, finish, hearAnswers, reload, retry, signIn, signOut };
}

test("Any mix of changes, refusals, failed merges, lost answers and people loses and mixes nothing", async () => {
  await forRandomCases(400, async (random) => {
    const household = createHousehold(random);
    for (let step = random.int(5, 50); step > 0; step -= 1) {
      const move = random.pick([
        "change",
        "change",
        "change",
        "change",
        "hearAnswers",
        "reload",
        "retry",
        "signIn",
        "signOut",
      ] as const);
      // biome-ignore lint/performance/noAwaitInLoops: the steps at one browser follow each other.
      await household[move]();
    }
    await household.finish("asha");
    await household.finish("ravi");
  });
});
