import {
  combineGuestAndServerProgress,
  mergeGuestProgressDraft,
} from "@/lib/sacredBharat/guestMergeClient";
import {
  type PassportDraft,
  type PassportVisit,
  type PlannedItem,
  plannedKey,
} from "@/lib/sacredBharat/passportDraft";
import {
  createLedger,
  type OnAnswer,
  planSlot,
  type Slot,
  visitSlot,
  withoutSent,
} from "./unanswered";

/** Where a guest's passport is kept. In the browser this is `guestStorage.ts`. */
export interface PassportShelf {
  forget: (saved: PassportDraft) => void;
  read: () => PassportDraft;
  /** Throws when the browser is full or keeps nothing. */
  write: (draft: PassportDraft) => void;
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
  | "waiting";

export interface PassportNotice {
  /** What the server said, for the page to put into words. */
  cause?: unknown;
  kind: PassportNoticeKind;
}

export interface PassportSnapshot {
  /** Signed in, and the account's passport has arrived. */
  isAccount: boolean;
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
  isOpen: false,
  notice: null,
  planned: [],
  visits: [],
};

/** After this long without an answer, the page says that a change is not saved yet. */
const PATIENCE_MS = 5000;

const nothing = (): PassportDraft => ({ visits: [], wishlist: [] });
const isEmpty = ({ visits, wishlist }: PassportDraft) =>
  visits.length === 0 && wishlist.length === 0;

const withVisit = (draft: PassportDraft, visit: PassportVisit): PassportDraft => {
  const isKnown = draft.visits.some(({ templeId }) => templeId === visit.templeId);
  return {
    ...draft,
    visits: isKnown
      ? draft.visits.map((known) => (known.templeId === visit.templeId ? visit : known))
      : [...draft.visits, visit],
  };
};
const withoutVisit = (draft: PassportDraft, id: string): PassportDraft => ({
  ...draft,
  visits: draft.visits.filter(({ templeId }) => templeId !== id),
});
const withoutPlan = (draft: PassportDraft, item: PlannedItem): PassportDraft => ({
  ...draft,
  wishlist: draft.wishlist.filter((known) => plannedKey(known) !== plannedKey(item)),
});
const withPlan = (draft: PassportDraft, item: PlannedItem): PassportDraft => {
  const others = withoutPlan(draft, item);
  return others.wishlist.length === draft.wishlist.length
    ? { ...draft, wishlist: [...draft.wishlist, item] }
    : draft;
};

/**
 * The passport every screen reads and changes.
 *
 * A guest's passport lives on the shelf in this browser. Once an account is attached, changes go to
 * the account, which shows them at once and takes them back if the server refuses. Until the server
 * has a new mark, a copy waits on the shelf: if the page closes too early, the next visit sends it.
 * Only a yes from the account takes anything off the shelf. A no puts back what was there before.
 */
export function createPassportStore(shelf: PassportShelf) {
  const listeners = new Set<() => void>();
  let snapshot = EMPTY_PASSPORT;
  let draft = nothing();
  let isKept = true;
  let hasStarted = false;
  let isSessionKnown = false;
  let isSignedIn = false;
  let account: PassportAccount | null = null;
  let saved = nothing();
  let notice: PassportNotice | null = null;
  const ledger = createLedger();
  /** How many changes the attached account still has to answer. */
  let sent = { unanswered: 0 };
  let patience: ReturnType<typeof setTimeout> | null = null;

  const publish = () => {
    const { visits, wishlist } = account ? combineGuestAndServerProgress(saved, draft) : draft;
    snapshot = {
      isAccount: account !== null,
      isOpen:
        hasStarted && (account !== null || !isEmpty(draft) || (isSessionKnown && !isSignedIn)),
      notice,
      planned: wishlist,
      visits,
    };
    for (const listener of listeners) {
      listener();
    }
  };
  const say = (next: PassportNotice | null) => {
    notice = next;
  };
  const settle = (kind: PassportNoticeKind) => {
    if (notice?.kind === kind) {
      notice = null;
    }
  };

  /** Changes what is on the shelf, starting from what is there now, since another tab may write too. */
  const changeDraft = (change: (current: PassportDraft) => PassportDraft) => {
    draft = change(isKept ? shelf.read() : draft);
    try {
      shelf.write(draft);
      draft = shelf.read();
      isKept = true;
      settle("not-kept");
    } catch {
      isKept = false;
    }
  };

  const changeAsGuest = (
    slots: readonly Slot[],
    change: (current: PassportDraft) => PassportDraft
  ) => {
    ledger.release(slots);
    changeDraft(change);
    if (!isKept) {
      say({ kind: "not-kept" });
    }
    publish();
  };

  const stopWaiting = () => {
    if (patience) {
      clearTimeout(patience);
      patience = null;
    }
    settle("waiting");
  };

  /** Tells the page when a change was refused or takes too long, and settles the shelf either way. */
  const awaitAnswer = async (request: Promise<void>, onAnswer: OnAnswer) => {
    const sentWith = sent;
    sentWith.unanswered += 1;
    patience ??= setTimeout(() => {
      say({ kind: "waiting" });
      publish();
    }, PATIENCE_MS);
    let refusal: PassportNotice | null = null;
    try {
      await request;
    } catch (cause) {
      refusal = { cause, kind: "refused" };
    }
    changeDraft((current) => onAnswer(current, refusal === null));
    sentWith.unanswered -= 1;
    if (sentWith === sent && sent.unanswered === 0) {
      stopWaiting();
    }
    if (refusal) {
      say(refusal);
    }
    publish();
    return refusal === null;
  };

  /** Changes these places on the shelf at once, and sends the change to the account. */
  const changeWithAccount = (
    slots: readonly Slot[],
    change: (current: PassportDraft) => PassportDraft,
    request: () => Promise<void>
  ) => {
    const before = isKept ? shelf.read() : draft;
    changeDraft(change);
    return awaitAnswer(request(), ledger.send(slots, before, draft));
  };

  /** The account holds what was sent. Marks made since then are not touched. */
  const forget = (merged: PassportDraft) => {
    const done = ledger.saved(merged);
    if (isKept) {
      shelf.forget(done);
      draft = shelf.read();
    } else {
      draft = withoutSent(draft, done);
    }
  };

  /** Changes still on their way to an account that leaves are not waited for on the page. */
  const letGo = () => {
    ledger.leave();
    sent = { unanswered: 0 };
    stopWaiting();
  };

  const mergeDraft = async (into: PassportAccount) => {
    const toSend = ledger.settledPart(draft);
    if (isEmpty(toSend)) {
      return;
    }
    settle("merge-failed");
    const { status } = await mergeGuestProgressDraft({
      clearDraft: forget,
      draft: toSend,
      merge: into.merge,
    });
    if (account === into) {
      say({ kind: status === "success" ? "merged" : "merge-failed" });
    }
    publish();
  };

  return {
    /** The account's passport arrived or changed. The first time, the guest's passport joins it. */
    accountArrived(from: PassportAccount, passport: PassportDraft) {
      const isFirst = account !== from;
      if (account && isFirst) {
        letGo();
      }
      account = from;
      saved = passport;
      if (isFirst) {
        settle("account-unreachable");
      }
      publish();
      if (isFirst) {
        mergeDraft(from);
      }
    },
    accountLeft() {
      account = null;
      saved = nothing();
      letGo();
      publish();
    },
    accountUnreachable() {
      if (!account) {
        say({ kind: "account-unreachable" });
        publish();
      }
    },
    clear() {
      const to = account;
      const slots = ledger.allSlots(draft);
      if (!to) {
        changeAsGuest(slots, nothing);
        return Promise.resolve(true);
      }
      const answer = changeWithAccount(slots, nothing, to.clear);
      publish();
      return answer;
    },
    dismissNotice() {
      say(null);
      publish();
    },
    /** Marks a place, or changes its date. `null` clears the date and leaving it out keeps it. */
    mark(templeId: string, visitedOn?: string | null) {
      const known = snapshot.visits.find((entry) => entry.templeId === templeId);
      const date = visitedOn === undefined ? known?.visitedOn : (visitedOn ?? undefined);
      const visit: PassportVisit = date ? { templeId, visitedOn: date } : { templeId };
      const to = account;
      if (!to) {
        changeAsGuest([visitSlot(templeId)], (current) => withVisit(current, visit));
        return Promise.resolve(true);
      }
      // The account may not know this place yet, so it is told the date this device has for it.
      const answer = changeWithAccount(
        [visitSlot(templeId)],
        (current) => withVisit(current, visit),
        () => to.mark(templeId, visitedOn === undefined ? known?.visitedOn : visitedOn)
      );
      publish();
      return answer;
    },
    plan(items: readonly PlannedItem[], planned: boolean) {
      const change = (current: PassportDraft) =>
        items.reduce(planned ? withPlan : withoutPlan, current);
      const to = account;
      if (!to) {
        changeAsGuest(items.map(planSlot), change);
        return Promise.resolve(true);
      }
      const answers = items.map((item) =>
        changeWithAccount(
          [planSlot(item)],
          (current) => (planned ? withPlan : withoutPlan)(current, item),
          () => to.plan(item, planned)
        )
      );
      publish();
      return Promise.all(answers).then((all) => all.every(Boolean));
    },
    retryMerge() {
      if (account) {
        mergeDraft(account);
        publish();
      }
    },
    sessionChanged(next: { isKnown: boolean; isSignedIn: boolean }) {
      ({ isKnown: isSessionKnown, isSignedIn } = next);
      publish();
    },
    /** Opens the shelf. Another tab that changes it calls this again. */
    shelfChanged() {
      hasStarted = true;
      if (isKept) {
        draft = shelf.read();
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
    unmark(templeId: string) {
      const change = (current: PassportDraft) => withoutVisit(current, templeId);
      const to = account;
      if (!to) {
        changeAsGuest([visitSlot(templeId)], change);
        return Promise.resolve(true);
      }
      const answer = changeWithAccount([visitSlot(templeId)], change, () => to.unmark(templeId));
      publish();
      return answer;
    },
  };
}

export type PassportStore = ReturnType<typeof createPassportStore>;
