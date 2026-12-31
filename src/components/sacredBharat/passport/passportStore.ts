import type { PassportDraft, PassportVisit, PlannedItem } from "@/lib/sacredBharat/passportDraft";
import {
  accepted,
  type Change,
  changed,
  isEmpty,
  nothing,
  refused,
  stillToMerge,
  type WaitingChange,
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

/** The signed-in person's passport on the server. Each call fails when the server refuses it. */
export interface PassportAccount {
  clear: () => Promise<void>;
  mark: (templeId: string, visitedOn?: string | null) => Promise<void>;
  merge: (draft: PassportDraft) => Promise<void>;
  plan: (item: PlannedItem, planned: boolean) => Promise<void>;
  unmark: (templeId: string) => Promise<void>;
}

export type PassportNoticeKind =
  | "account-unreachable"
  | "merge-failed"
  | "merged"
  | "not-kept"
  | "refused"
  | "waiting"
  | "waiting-here";

export interface PassportNotice {
  /** What the server said, for the page to put into words. */
  cause?: unknown;
  kind: PassportNoticeKind;
}

export interface PassportSnapshot {
  /** Signed in, and the account's passport has arrived. */
  isAccount: boolean;
  /** We know that nobody is signed in. */
  isGuest: boolean;
  /** False until we know what is in the passport, so that a full one is never shown as empty. */
  isOpen: boolean;
  notice: PassportNotice | null;
  /** In the order they were planned. */
  planned: readonly PlannedItem[];
  /** In the order they were marked. */
  visits: readonly PassportVisit[];
}

export const EMPTY_PASSPORT: PassportSnapshot = {
  isAccount: false,
  isGuest: false,
  isOpen: false,
  notice: null,
  planned: [],
  visits: [],
};

/** After this long without an answer, the page says that a change is not saved yet. */
const PATIENCE_MS = 5000;

const newId = () => crypto.getRandomValues(new Uint32Array(3)).join("-");

/** One open line to one account, until it leaves. */
interface Line {
  account: PassportAccount;
  /** Sent, and not answered. */
  sent: Map<string, Change>;
}

function request(to: PassportAccount, change: Change): Promise<void> {
  switch (change.kind) {
    case "clear":
      return to.clear();
    case "mark":
      return to.mark(change.templeId, change.visitedOn);
    case "merge":
      return to.merge(change.draft);
    case "plan":
      return to.plan(change.item, change.planned);
    default:
      return to.unmark(change.templeId);
  }
}

/** What the page has to say when the account refuses a change, or null when it takes it. */
async function refusalOf(by: PassportAccount, change: Change): Promise<PassportNotice | null> {
  try {
    await request(by, change);
    return null;
  } catch (cause) {
    return change.kind === "merge" ? { kind: "merge-failed" } : { cause, kind: "refused" };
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
  let saved = nothing();
  let notice: PassportNotice | null = null;
  let patience: ReturnType<typeof setTimeout> | null = null;

  const publish = () => {
    const passport = owner ? waiting.reduce(changed, saved) : draft;
    const isGuest = isSessionKnown && !owner;
    snapshot = {
      isAccount: line !== null,
      isGuest,
      isOpen: hasStarted && (line !== null || isGuest || !isEmpty(passport)),
      notice,
      planned: passport.wishlist,
      visits: passport.visits,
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

  /** Changes somebody's list, here and in the browser, where other tabs add to it too. */
  const changeWaiting = (
    of: string,
    change: (list: readonly WaitingChange[]) => WaitingChange[]
  ) => {
    if (of === owner) {
      waiting = change(waiting);
    }
    keep(() => shelf.writeWaiting(of, change(shelf.readWaiting(of))));
  };

  const stopWaiting = () => {
    if (patience) {
      clearTimeout(patience);
      patience = null;
    }
    settle("waiting", "waiting-here");
  };

  /** Sends one change, and settles the list when the account answers. */
  const send = async (over: Line, of: string, change: WaitingChange) => {
    const sent = change.kind === "merge" ? change.draft : nothing();
    over.sent.set(change.id, change);
    patience ??= setTimeout(() => {
      say({ kind: isKept ? "waiting" : "waiting-here" });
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
      if (over.sent.size === 0) {
        stopWaiting();
      }
      if (refusal || change.kind === "merge") {
        say(refusal ?? { kind: "merged" });
      }
    }
    publish();
    return refusal === null;
  };

  /** Puts one change on the person's list, and sends it when their account is open. */
  const add = (of: string, change: Change) => {
    const entry: WaitingChange = { ...change, id: newId() };
    changeWaiting(of, (list) => [...list, entry]);
    return line ? send(line, of, entry) : Promise.resolve(true);
  };

  /** A guest who signs in takes the passport of this browser along, and leaves none behind. */
  const takeDraft = () => {
    if (!owner || isEmpty(draft)) {
      return;
    }
    const taken = draft;
    draft = nothing();
    add(owner, { draft: taken, kind: "merge" });
    if (isKept) {
      shelf.forget(taken);
    }
  };

  const makeChanges = (changes: readonly Change[]) => {
    if (owner) {
      const of = owner;
      const answers = changes.map((each) => add(of, each));
      publish();
      return Promise.all(answers).then((all) => all.every(Boolean));
    }
    // Another tab may have written since, so a guest's change starts from what is there now.
    draft = changes.reduce(changed, isKept ? shelf.read() : draft);
    keep(() => shelf.write(draft));
    if (!isKept) {
      say({ kind: "not-kept" });
    }
    publish();
    return Promise.resolve(true);
  };

  const hangUp = () => {
    line = null;
    saved = nothing();
    stopWaiting();
  };

  return {
    /** The account's passport arrived or changed. The first time, everything that waits is sent. */
    accountArrived(from: PassportAccount, passport: PassportDraft) {
      if (!owner) {
        return;
      }
      saved = passport;
      if (line?.account !== from) {
        const [of, opened]: [string, Line] = [owner, { account: from, sent: new Map() }];
        line = opened;
        settle("account-unreachable");
        for (const entry of waiting) {
          send(opened, of, entry);
        }
      }
      publish();
    },
    accountLeft() {
      hangUp();
      publish();
    },
    accountUnreachable() {
      if (!line) {
        say({ kind: "account-unreachable" });
        publish();
      }
    },
    clear: () => makeChanges([{ kind: "clear" }]),
    dismissNotice() {
      say(null);
      publish();
    },
    /** Marks a place, or changes its date. `null` clears the date and leaving it out keeps it. */
    mark(templeId: string, visitedOn?: string | null) {
      const known = snapshot.visits.find((visit) => visit.templeId === templeId)?.visitedOn;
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
          const toSend = stillToMerge(entry.draft, sentAlready);
          if (!isEmpty(toSend)) {
            send(line, owner, { ...entry, draft: toSend });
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
        hangUp();
        owner = known;
        waiting = known ? shelf.readWaiting(known) : [];
        takeDraft();
      }
      if (isSessionKnown && !owner) {
        settle("account-unreachable");
      }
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
