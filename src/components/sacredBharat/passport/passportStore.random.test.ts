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
  settle,
  temple,
} from "./testPassport";

const places = SITES.slice(0, 7).map(({ id }) => id);
const nothing = (): PassportDraft => ({ visits: [], wishlist: [] });

type Move = "clear" | "mark" | "unmark" | "unwish" | "wish";

/** What one person did, for good or still without an answer. A refused change is taken out again. */
interface Deed {
  apply: (to: PassportDraft) => PassportDraft;
  /** The account took it, but the page closed before it heard so. */
  hasArrived?: boolean;
  isJoining: boolean;
  isWaiting: boolean;
  /** Takes this away: a place, a plan, or everything. */
  removes?: string;
  /** The place or plan it is about. */
  slot?: string;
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
    const waiting = deedsOf(owner).filter(({ isWaiting }) => isWaiting);
    for (const [index, deed] of waiting.entries()) {
      // A mark that was undone later is not sent again.
      const isUndone = waiting
        .slice(index + 1)
        .some(({ removes }) => removes !== undefined && removes === deed.slot);
      if (!isUndone) {
        sent.push({ deed, isRefused, owner, turn });
      }
    }
    check();
  };

  /** The account said yes, also to leaving out what this deed undid. */
  const settleDeed = (owner: string, deed: Deed) => {
    const list = deedsOf(owner);
    for (const older of list.slice(0, list.indexOf(deed) + 1)) {
      const isUndone =
        deed.removes !== undefined && (deed.removes === "all" || deed.removes === older.slot);
      if (older === deed || isUndone) {
        older.isWaiting = false;
        older.hasArrived = false;
      }
    }
  };

  const hearAnswers = async () => {
    note("the answers arrive");
    const answers = sent;
    sent = [];
    await server.deliver();
    for (const { deed, isRefused, owner, turn: sentIn } of answers) {
      if (!isRefused) {
        settleDeed(owner, deed);
      } else if (deed.isWaiting && !deed.isJoining && person === owner && sentIn === turn) {
        deeds.set(
          owner,
          deedsOf(owner).filter((other) => other !== deed)
        );
      }
    }
    check();
  };
  /** A full browser loses what waits when the page closes, and says so. So all is saved first. */
  const makeRoom = async () => {
    if (!shelf.isFull) {
      return;
    }
    await retry();
    note("there is room again");
    shelf.isFull = false;
    act("mark", places[0], false);
  };
  const signOut = async () => {
    if (person) {
      await makeRoom();
      if (sent.some(({ deed }) => deed.removes === "all")) {
        await hearAnswers();
      }
      note(`${person} signs out`);
      server.signOut(store);
      person = null;
      check();
    }
  };
  const signIn = (owner = pick(["asha", "asha", "ravi"]), isRefused = chance(3)) => {
    if (!person) {
      note(`${owner} signs in${isRefused ? ", everything is refused" : ""}`);
      open(owner, isRefused);
    }
  };
  const reload = async () => {
    await makeRoom();
    const arrived = int(0, sent.length);
    const isRefused = chance(3);
    note(`reload, ${arrived} of ${sent.length} arrived${isRefused ? ", then refused" : ""}`);
    server.closePage(store, arrived);
    for (const { deed, isRefused: wasRefused } of sent.slice(0, arrived)) {
      deed.hasArrived ||= !wasRefused;
    }
    if (person) {
      forgetClears(person);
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
      for (const deed of deedsOf(owner).filter((one) => one.isWaiting && one.isJoining)) {
        sent.push({ deed, isRefused: false, owner, turn });
      }
      check();
    }
  };

  /** "Start again" is not carried over. If it arrived, what still waited is sent after it. */
  const forgetClears = (owner: string) => {
    const list = deedsOf(owner);
    const cleared = list
      .map(({ hasArrived, removes }) => removes === "all" && hasArrived === true)
      .lastIndexOf(true);
    const rest = list.filter(({ isWaiting, removes }) => !(removes === "all" && isWaiting));
    if (cleared === -1) {
      deeds.set(owner, rest);
      return;
    }
    // What the account had before is gone, but it still decided those places for an older guest's
    // passport that waits.
    const decided = (deed: Deed): Deed[] => {
      const [what, id] = deed.slot?.split(" ") ?? [];
      return id ? [{ ...deed, apply: what === "visit" ? noVisit(id) : plan(id, false) }] : [];
    };
    const before = new Set(list.slice(0, cleared));
    deeds.set(
      owner,
      rest.flatMap((deed) => (deed.isWaiting || !before.has(deed) ? [deed] : decided(deed)))
    );
  };

  const change = () => {
    const move = pick(["mark", "mark", "mark", "unmark", "wish", "unwish", "clear"] as const);
    act(move, pick(places), person !== null && chance(3));
  };
  const act = (move: Move, id: string, isRefused: boolean) => {
    server.refuses = isRefused;
    note(`${move} ${id}${isRefused ? ", refused" : ""}`);
    let deed: Pick<Deed, "apply" | "removes" | "slot"> = { apply: nothing, removes: "all" };
    const [place, wish] = [`visit ${id}`, `plan ${id}`];
    if (move === "mark") {
      const date = pick(["2015", "2019", "2021-03", null]);
      deed = { apply: visit(id, date), slot: place };
      store.mark(id, date);
    } else if (move === "unmark") {
      deed = { apply: noVisit(id), removes: place, slot: place };
      store.unmark(id);
    } else if (move === "clear") {
      store.clear();
    } else {
      const isWished = move === "wish";
      deed = { apply: plan(id, isWished), slot: wish, ...(!isWished && { removes: wish }) };
      store.plan([temple(id)], isWished);
    }
    if (person) {
      const done: Deed = { ...deed, isJoining: false, isWaiting: true };
      deeds.set(person, [...deedsOf(person), done]);
      sent.push({ deed: done, isRefused, owner: person, turn });
    } else {
      guest = deed.apply(guest);
    }
    check();
  };
  const fill = () => {
    note("the browser is full");
    shelf.isFull = true;
  };

  /** Whatever went wrong on the way, one visit on a good line brings everything home. */
  const finish = async (owner: string) => {
    await signOut();
    await makeRoom();
    server.closePage(store);
    sent = [];
    store = openPage(shelf);
    signIn(owner, false);
    await hearAnswers();
    expect(plain(server.saved(owner))).toEqual(plain(truthOf(owner)));
    expect(shelf.readWaiting(owner)).toEqual([]);
    expect(shelf.read()).toEqual(nothing());
  };

  return { change, fill, finish, hearAnswers, reload, retry, signIn, signOut };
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
        "fill",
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

/** What one browser of a person with two did last to a place. */
interface Press {
  /** What the laptop chose. It has always seen everything, so its choice is the later one. */
  date?: string | null;
  isLit: boolean;
}

/** The same person on a phone with a bad line and on a laptop with a good one. */
function createTwoBrowsers({ chance, int, note, pick }: RandomCase) {
  const [phone, server] = [createShelf(), createServer()];
  let onPhone = openPage(phone);
  server.signIn(onPhone, "asha");
  const onLaptop = openPage(createShelf());
  server.signIn(onLaptop, "asha");
  /** The last press for each place that nobody refused, on either of the two. */
  let last = new Map<string, Press>();

  const press = (store: PassportStore, name: string) => {
    const id = pick(places);
    const move = pick(["mark", "mark", "mark", "unmark", "clear"] as const);
    note(`${name}: ${move} ${id}`);
    if (move === "mark") {
      const date = pick(["2015", "2019", null]);
      store.mark(id, date);
      last.set(id, { isLit: true, ...(store === onLaptop && { date }) });
    } else if (move === "unmark") {
      store.unmark(id);
      last.set(id, { isLit: false });
    } else {
      store.clear();
      last = new Map();
    }
  };
  /** Nothing that was marked after the last removal may be missing. */
  const check = () => {
    const lit = server.saved("asha").visits.map(({ templeId }) => templeId);
    const expected = [...last].filter(([, { isLit }]) => isLit).map(([id]) => id);
    expect(expected.filter((id) => !lit.includes(id))).toEqual([]);
    const dates = datesOf(server.saved("asha"));
    for (const [id, { date }] of last) {
      if (date !== undefined) {
        expect({ [id]: dates[id] }).toEqual({ [id]: date ?? "" });
      }
    }
    expect(plain({ visits: [...onPhone.snapshot().visits], wishlist: [] })).toEqual(
      plain({ visits: [...onLaptop.snapshot().visits], wishlist: [] })
    );
  };
  const comeBack = async (arrived: number) => {
    note(`phone: closes, ${arrived} arrived, and opens on a good line`);
    server.closePage(onPhone, arrived);
    server.isSlow = false;
    onPhone = openPage(phone);
    server.signIn(onPhone, "asha");
    await settle();
    check();
  };

  return {
    comeBack: () => comeBack(int(0, 6)),
    async laptop() {
      server.isSlow = false;
      press(onLaptop, "laptop");
      await settle();
    },
    async phone() {
      server.isSlow = !chance(4);
      press(onPhone, "phone");
      await settle();
    },
    async phoneHears() {
      note("phone: the line is back");
      server.isSlow = false;
      await server.deliver();
      check();
    },
  };
}

test("Nothing that was marked last on one browser is taken away by the other", async () => {
  await forRandomCases(400, async (random) => {
    const both = createTwoBrowsers(random);
    for (let step = random.int(5, 40); step > 0; step -= 1) {
      const move = random.pick([
        "comeBack",
        "laptop",
        "laptop",
        "phone",
        "phone",
        "phone",
        "phoneHears",
      ] as const);
      // biome-ignore lint/performance/noAwaitInLoops: the steps of one person follow each other.
      await both[move]();
    }
    await both.comeBack();
  });
});
