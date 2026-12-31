import type { PassportDraft, PassportVisit, PlannedItem } from "@/lib/sacredBharat/passportDraft";
import {
  accepted,
  type Change,
  changed,
  isEmpty,
  nothing,
  refused,
  stillToMerge,
  toSend,
  type WaitingChange,
  withoutAll,
} from "./waiting";

/** What this browser keeps. In the browser it is `guestStorage.ts` and `waitingStorage.ts`. */
export interface PassportShelf {
  /** Takes these out of the guest's passport, and leaves what another tab added since. */
  forget: (moved: PassportDraft) => void;
  /** The passport of a guest: marks that belong to no account yet. */
  read: () => PassportDraft;
  /** What one person's account has not said yes to. */
  readWaiting: (owner: string) => WaitingChange[];
  /** Throws when the browser is full or keeps nothing, and so does `writeWaiting`. */
  write: (draft: PassportDraft) => void;
  writeWaiting: (owner: string, changes: readonly WaitingChange[]) => void;
}

/** The signed-in person's passport on the server. */
export interface PassportAccount {
  /** Sends one change. Fails when the server refuses it. */
  save: (change: WaitingChange) => Promise<void>;
}

/** What the account holds, and the version the server gave it. */
export interface SavedPassport extends PassportDraft {
  /** The month a Citius trip gives a place, for as long as the pilgrim chooses no date. */
  tripMonths?: ReadonlyMap<string, string>;
  version: number;
}

export type PassportNoticeKind =
  | "account-unreachable"
  | "clear-failed"
  | "clear-unknown"
  | "merge-failed"
  | "merged"
  | "newer-date"
  | "not-kept"
  | "refused"
  | "session-unknown"
  | "waiting"
  | "waiting-here";

export interface PassportNotice {
  /** What the server said, for the page to put into words. */
  cause?: unknown;
  /** How many changes were refused together. */
  count?: number;
  kind: PassportNoticeKind;
  /** The place whose date stands, chosen later on another device, and that date. */
  templeId?: string;
  visitedOn?: string;
}

export interface PassportSnapshot {
  /** Signed in, and the account's passport has arrived. */
  isAccount: boolean;
  /** We know that nobody is signed in. */
  isGuest: boolean;
  /** We know who is signed in, even if their account is not open. */
  isMember: boolean;
  /** False until we know what is in the passport, so that a full one is never shown as empty. */
  isOpen: boolean;
  /** The account has everything that is shown. */
  isSaved: boolean;
  /** We cannot find out right now what is in it. */
  isUnreachable: boolean;
  notice: PassportNotice | null;
  /** In the order they were planned. */
  planned: readonly PlannedItem[];
  /** In the order they were marked. */
  visits: readonly PassportVisit[];
}

export const EMPTY_PASSPORT: PassportSnapshot = {
  isAccount: false,
  isGuest: false,
  isMember: false,
  isOpen: false,
  isSaved: false,
  isUnreachable: false,
  notice: null,
  planned: [],
  visits: [],
};

/** After this long without an answer, the page says that a change is not saved yet. */
const PATIENCE_MS = 5000;

const newId = () => crypto.getRandomValues(new Uint32Array(3)).join("-");

const UNSENT = -1;
const firstSent = (entry: WaitingChange, version: number): WaitingChange =>
  entry.kind === "merge" && entry.seen.version === UNSENT
    ? { ...entry, seen: { ...entry.seen, version } }
    : entry;

/** One open line to one account, until it leaves. */
interface Line {
  account: PassportAccount;
  /** How many were refused since the last time that everything was answered. */
  refusedCount: number;
  /** Sent, and not answered. */
  sent: Map<string, Change>;
}

const REFUSALS = { clear: "clear-failed", merge: "merge-failed" } as const;

/** What the page has to say when the account refuses a change, or null when it takes it. */
async function refusalOf(
  by: PassportAccount,
  change: WaitingChange
): Promise<PassportNotice | null> {
  try {
    await by.save(change);
    return null;
  } catch (cause) {
    const kind = change.kind === "clear" || change.kind === "merge" ? REFUSALS[change.kind] : null;
    return { cause, kind: kind ?? "refused" };
  }
}

/**
 * The passport every screen reads and changes.
 *
 * A guest's passport lives on the shelf in this browser. Once someone is signed in it becomes their
 * first change, and every change waits in their own list until the account says yes (`waiting.ts`).
 */
export function createPassportStore(shelf: PassportShelf) {
  const listeners = new Set<() => void>();
  let snapshot = EMPTY_PASSPORT;
  let draft = nothing();
  let isKept = true;
  let hasStarted = false;
  let isSessionKnown = false;
  /** The account's id, as soon as we know who is signed in. The account itself opens later. */
  let owner: string | null = null;
  let waiting: WaitingChange[] = [];
  let line: Line | null = null;
  let saved: SavedPassport = { ...nothing(), version: 0 };
  /** Guests' passports that joined a list here while the browser had no room to keep that list. */
  let leftOnShelf = new Map<string, PassportDraft>();
  let isUnreachable = false;
  let notice: PassportNotice | null = null;
  let patience: ReturnType<typeof setTimeout> | null = null;

  /** What the person chose themselves, without what a trip adds. */
  const ownPassport = () => (owner ? waiting.reduce<PassportDraft>(changed, saved) : draft);

  /** A trip's month shows only where nobody chose a date, or chose to have none. */
  const withTripMonth = (visit: PassportVisit): PassportVisit => {
    const { templeId, visitedOn } = visit;
    const month = owner && saved.tripMonths?.get(templeId);
    const isChosen = waiting.some(
      (change) =>
        change.kind === "mark" && change.templeId === templeId && change.visitedOn !== undefined
    );
    return month && !visitedOn && !isChosen ? { templeId, visitedOn: month } : visit;
  };

  const publish = () => {
    const passport = ownPassport();
    const isGuest = isSessionKnown && !owner;
    snapshot = {
      isAccount: line !== null,
      isGuest,
      isMember: owner !== null,
      isOpen: hasStarted && (line !== null || isGuest || !isEmpty(passport)),
      isSaved: line !== null && waiting.length === 0,
      isUnreachable,
      notice,
      planned: passport.wishlist,
      visits: passport.visits.map(withTripMonth),
    };
    for (const listener of listeners) {
      listener();
    }
  };
  const say = (next: PassportNotice | null) => {
    notice = next;
  };
  const settle = (...kinds: PassportNoticeKind[]) => {
    if (notice && kinds.includes(notice.kind)) {
      notice = null;
    }
  };

  /** Writes to the browser, and remembers whether it keeps anything. */
  const keep = (write: () => void) => {
    try {
      write();
      isKept = true;
      settle("not-kept");
    } catch {
      isKept = false;
    }
  };

  /** Takes from the guest's shelf what an account has, or what a list in the browser now keeps. */
  const tidyShelf = () => {
    const waitingById = new Map(waiting.map((entry) => [entry.id, entry]));
    for (const [id, left] of leftOnShelf) {
      const entry = waitingById.get(id);
      const needed = !isKept && entry?.kind === "merge" ? entry.draft : nothing();
      const done = withoutAll(left, needed);
      const still = withoutAll(left, done);
      try {
        shelf.forget(done);
      } catch {
        // A browser that keeps nothing has nothing to give up.
      }
      leftOnShelf.set(id, still);
    }
    leftOnShelf = new Map([...leftOnShelf].filter(([, left]) => !isEmpty(left)));
  };

  /** Changes somebody's list, here and in the browser, where other tabs add to it too. */
  const changeWaiting = (
    of: string,
    change: (list: readonly WaitingChange[]) => WaitingChange[]
  ) => {
    if (of !== owner) {
      try {
        shelf.writeWaiting(of, change(shelf.readWaiting(of)));
      } catch {
        // Their list stays as it was, and is sent again. It says nothing about what is shown now.
      }
      return;
    }
    waiting = change(waiting);
    const before = new Set(shelf.readWaiting(of).map(({ id }) => id));
    const stored = change(shelf.readWaiting(of));
    const here = new Set(waiting.map(({ id }) => id));
    const others = stored.filter(({ id }) => !here.has(id));
    keep(() => shelf.writeWaiting(of, [...others, ...waiting]));
    if (!isKept && stored.every(({ id }) => before.has(id))) {
      try {
        // No room for everything. What the account has answered can still go.
        shelf.writeWaiting(of, stored);
      } catch {
        // Then the browser keeps nothing at all.
      }
    }
    tidyShelf();
  };

  const stopWaiting = () => {
    if (patience) {
      clearTimeout(patience);
      patience = null;
    }
    settle("clear-unknown", "waiting", "waiting-here");
  };

  /** Says so when another device chose a later date than the one that was just sent. */
  const sayNewerDate = (change: Change) => {
    if (change.kind !== "mark" || change.visitedOn === undefined) {
      return;
    }
    const { templeId } = change;
    const isDecidedLater = waiting.some(
      (other) => "templeId" in other && other.templeId === templeId
    );
    const visit = saved.visits.find((known) => known.templeId === templeId);
    if (visit && !isDecidedLater && visit.visitedOn !== (change.visitedOn ?? undefined)) {
      say({ kind: "newer-date", ...visit });
    }
  };

  const sayAnswer = (over: Line, change: Change, refusal: PassportNotice | null) => {
    if (refusal) {
      over.refusedCount += refusal.kind === "refused" ? 1 : 0;
      say({ ...refusal, count: over.refusedCount });
    } else if (change.kind === "merge") {
      say({ kind: "merged" });
    } else {
      sayNewerDate(change);
    }
    if (over.sent.size === 0) {
      over.refusedCount = 0;
      stopWaiting();
    }
  };

  /** Sends one change, and settles the list when the account answers. */
  const send = async (over: Line, of: string, change: WaitingChange) => {
    const sent = change.kind === "merge" ? change.draft : nothing();
    over.sent.set(change.id, change);
    patience ??= setTimeout(() => {
      const isClearing = [...over.sent.values()].some(({ kind }) => kind === "clear");
      const kept = isKept ? "waiting" : "waiting-here";
      say({ kind: isClearing ? "clear-unknown" : kept });
      publish();
    }, PATIENCE_MS);
    const refusal = await refusalOf(over.account, change);
    over.sent.delete(change.id);
    if (refusal === null) {
      changeWaiting(of, (list) => accepted(list, change, sent));
    } else if (over === line) {
      changeWaiting(of, (list) => refused(list, change));
    }
    // A no after the person has left may only mean that they left. The next visit asks again.
    if (over === line) {
      sayAnswer(over, change, refusal);
    }
    publish();
    return refusal === null;
  };

  /** A change with a name of its own, and what this page knew when it was made. */
  const named = (change: Change): WaitingChange => ({
    ...change,
    id: newId(),
    seen: { changes: waiting.map(({ id }) => id), version: saved.version },
  });

  /** Puts one change on the person's list, and sends it when their account is open. */
  const add = (of: string, entry: WaitingChange) => {
    changeWaiting(of, (list) => [...list, entry]);
    return line ? send(line, of, entry) : Promise.resolve(true);
  };

  /** A guest who signs in takes the passport of this browser along, and leaves none behind. */
  const takeDraft = () => {
    if (!owner || isEmpty(draft)) {
      return;
    }
    const joining = named({ draft, kind: "merge" });
    const seen = { ...joining.seen, version: line ? saved.version : UNSENT };
    const change: WaitingChange = { ...joining, seen };
    // Without room the shelf may still have an older form of these. It has to go too.
    const kept = shelf.read();
    leftOnShelf.set(change.id, withoutAll(kept, withoutAll(kept, draft)));
    draft = nothing();
    add(owner, change);
  };

  const makeChanges = (changes: readonly Change[]) => {
    if (owner) {
      const of = owner;
      const answers = changes.map((each) => add(of, named(each)));
      publish();
      return Promise.all(answers).then((all) => all.every(Boolean));
    }
    // Another tab may have written since, so a guest's change starts from what is there now.
    draft = changes.reduce(changed, isKept ? shelf.read() : draft);
    keep(() => shelf.write(draft));
    if (!isKept) {
      try {
        // No room for the whole passport. This change alone may fit, and an undo always does.
        shelf.write(changes.reduce(changed, shelf.read()));
      } catch {
        // Then the shelf stays as it was, and the page says so.
      }
      say({ kind: "not-kept" });
    }
    publish();
    return Promise.resolve(true);
  };

  const hangUp = () => {
    line = null;
    saved = { ...nothing(), version: 0 };
    stopWaiting();
    if (waiting.some(({ kind }) => kind === "clear")) {
      waiting = waiting.filter(({ kind }) => kind !== "clear");
      say({ kind: "clear-failed" });
    }
  };

  /** Everything that waits goes to the account that has just opened. */
  const openLine = (of: string, account: PassportAccount) => {
    const opened: Line = { account, refusedCount: 0, sent: new Map() };
    line = opened;
    // A guest's passport was not made on top of any version. It counts from when it is first sent.
    if (waiting.some(({ kind, seen }) => kind === "merge" && seen.version === UNSENT)) {
      changeWaiting(of, (list) => list.map((entry) => firstSent(entry, saved.version)));
    }
    isUnreachable = false;
    settle("account-unreachable", "session-unknown");
    for (const entry of toSend(waiting)) {
      send(opened, of, entry);
    }
  };

  return {
    /** The account's passport arrived or changed. The first time, everything that waits is sent. */
    accountArrived(from: PassportAccount, passport: SavedPassport) {
      if (!owner) {
        return;
      }
      saved = passport;
      if (isEmpty(passport)) {
        settle("clear-failed");
      }
      if (line?.account !== from) {
        openLine(owner, from);
      }
      publish();
    },
    accountLeft() {
      hangUp();
      publish();
    },
    accountUnreachable() {
      if (!line) {
        isUnreachable = true;
        say({ kind: "account-unreachable" });
        publish();
      }
    },
    /** Starts again. Only an open account can do it: it is never kept for a later visit. */
    clear() {
      if (owner && !line) {
        say({ kind: "clear-failed" });
        publish();
        return Promise.resolve(false);
      }
      return makeChanges([{ kind: "clear" }]);
    },
    dismissNotice() {
      say(null);
      publish();
    },
    /** Marks a place, or changes its date. `null` clears the date and leaving it out keeps it. */
    mark(templeId: string, visitedOn?: string | null) {
      const known = ownPassport().visits.find((visit) => visit.templeId === templeId)?.visitedOn;
      const date = visitedOn === undefined ? known : visitedOn;
      return makeChanges([
        { kind: "mark", templeId, ...(date !== undefined && { visitedOn: date }) },
      ]);
    },
    plan: (items: readonly PlannedItem[], planned: boolean) =>
      makeChanges(items.map((item) => ({ item, kind: "plan", planned }))),
    /** Sends a guest's passport again that the account refused. */
    retryMerge() {
      if (!(line && owner)) {
        return;
      }
      settle("merge-failed");
      const sentAlready = [...line.sent.values()];
      for (const entry of waiting) {
        if (entry.kind === "merge" && !line.sent.has(entry.id)) {
          const rest = stillToMerge(entry.draft, sentAlready);
          if (!isEmpty(rest)) {
            send(line, owner, { ...entry, draft: rest });
          }
        }
      }
      publish();
    },
    /** Who is signed in. A check that failed or still runs tells us nothing new. */
    sessionChanged(next: { isKnown: boolean; owner?: string }) {
      isSessionKnown = next.isKnown;
      const known = next.owner ?? null;
      if (next.isKnown && known !== owner) {
        waiting = [];
        leftOnShelf = new Map();
        hangUp();
        owner = known;
        waiting = known ? shelf.readWaiting(known) : [];
        draft = known ? draft : shelf.read();
        takeDraft();
      }
      if (isSessionKnown && !owner) {
        isUnreachable = false;
        settle("account-unreachable", "session-unknown");
      }
      publish();
    },
    /** We could not find out whether anybody is signed in. */
    sessionFailed() {
      isSessionKnown = false;
      isUnreachable = true;
      say({ kind: "session-unknown" });
      publish();
    },
    /** Opens the shelf. Another tab that changes it calls this again. */
    shelfChanged() {
      hasStarted = true;
      if (isKept) {
        draft = shelf.read();
        if (owner) {
          // Another tab may have settled what waits here without being on its way from here.
          const now = new Map(shelf.readWaiting(owner).map((entry) => [entry.id, entry]));
          waiting = waiting.flatMap((entry) =>
            line?.sent.has(entry.id) ? [entry] : (now.get(entry.id) ?? [])
          );
          takeDraft();
        }
      }
      publish();
    },
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    unmark: (templeId: string) => makeChanges([{ kind: "unmark", templeId }]),
  };
}

export type PassportStore = ReturnType<typeof createPassportStore>;
