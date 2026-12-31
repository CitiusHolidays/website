import { type PassportDraft, type PlannedItem, plannedKey } from "@/lib/sacredBharat/passportDraft";

/*
 * What waits on this browser's shelf while the account has not answered.
 *
 * A refused change must leave the shelf as it was before that change, which may be a visit that only
 * this device holds. Several changes to one place can be on their way at once, so each place keeps
 * what the shelf held before the first of them, and every change since that is still unanswered.
 */

/** One visit or one plan, wherever it stands in a draft. */
export interface Slot {
  /** The draft with this one entry as it is in `from`, in the same position. */
  copy: (from: PassportDraft, to: PassportDraft) => PassportDraft;
  key: string;
  /** What a draft says here. Null when it has no such entry. */
  read: (draft: PassportDraft) => string | null;
}

const NOTHING: PassportDraft = { visits: [], wishlist: [] };

function replaceIn<Item>(to: Item[], from: Item[], isIt: (item: Item) => boolean) {
  const others = to.filter((item) => !isIt(item));
  const at = from.findIndex(isIt);
  return at === -1 ? others : [...others.slice(0, at), from[at], ...others.slice(at)];
}

export function visitSlot(id: string): Slot {
  const isIt = ({ templeId }: { templeId: string }) => templeId === id;
  return {
    copy: (from, to) => ({ ...to, visits: replaceIn(to.visits, from.visits, isIt) }),
    key: `visit:${id}`,
    read(draft) {
      const visit = draft.visits.find(isIt);
      return visit ? (visit.visitedOn ?? "") : null;
    },
  };
}

export function planSlot(planned: PlannedItem): Slot {
  const key = plannedKey(planned);
  const isIt = (item: PlannedItem) => plannedKey(item) === key;
  return {
    copy: (from, to) => ({ ...to, wishlist: replaceIn(to.wishlist, from.wishlist, isIt) }),
    key: `plan:${key}`,
    read: (draft) => (draft.wishlist.some(isIt) ? key : null),
  };
}

const slotsOf = ({ visits, wishlist }: PassportDraft): Slot[] => [
  ...visits.map(({ templeId }) => visitSlot(templeId)),
  ...wishlist.map(planSlot),
];

interface Entry {
  /** The shelf before all of the changes, or nothing once the account has answered yes. */
  before: PassportDraft;
  /** The shelf after each change that still waits for its answer. */
  changes: PassportDraft[];
  /** Somebody has changed this place since that account left, so its answers no longer count here. */
  isOver: boolean;
  slot: Slot;
}

/** Answers with what the shelf should hold, now that the account said yes or no to a change. */
export type OnAnswer = (draft: PassportDraft, isAccepted: boolean) => PassportDraft;

function answerEntry(
  entry: Entry,
  change: PassportDraft,
  draft: PassportDraft,
  isAccepted: boolean
) {
  const { changes, slot } = entry;
  const at = changes.indexOf(change);
  if (at === -1 || entry.isOver) {
    return draft;
  }
  const shown = changes.at(-1) ?? NOTHING;
  if (isAccepted) {
    // The account answers in order, so it has dealt with everything sent before this too.
    entry.before = NOTHING;
    changes.splice(0, at + 1);
  } else {
    changes.splice(at, 1);
  }
  // Another tab may have put something else there meanwhile. That is newer, so it stays.
  return slot.read(draft) === slot.read(shown)
    ? slot.copy(changes.at(-1) ?? entry.before, draft)
    : draft;
}

/** Every change the accounts have not answered yet. */
export function createLedger() {
  const open = new Map<string, Entry>();
  /** Changes sent to an account that has left since. */
  let former: Entry[] = [];

  const release = (slots: readonly Slot[]) => {
    const keys = new Set(slots.map(({ key }) => key));
    for (const entry of former) {
      entry.isOver ||= keys.has(entry.slot.key);
    }
    former = former.filter(({ changes, isOver }) => !isOver && changes.length > 0);
  };

  /** The part of a draft with nothing on its way. The rest is settled by its own answers. */
  const settledPart = (draft: PassportDraft) =>
    [...open.values()].reduce((rest, { slot }) => slot.copy(NOTHING, rest), draft);

  return {
    /** Every place that a draft holds, or that a refusal could still bring back. */
    allSlots(draft: PassportDraft): Slot[] {
      const waiting = [...open.values(), ...former].map(({ slot }) => slot);
      return [...new Map([...slotsOf(draft), ...waiting].map((slot) => [slot.key, slot])).values()];
    },
    /** The account has left. Its answers still count, until somebody changes the same place. */
    leave() {
      former.push(...open.values());
      open.clear();
    },
    /** A guest changed these places, so late answers from an earlier account leave them alone. */
    release,
    /** The account now holds these too. Answers with the part that can leave the shelf at once. */
    saved(sent: PassportDraft): PassportDraft {
      for (const entry of open.values()) {
        if (entry.slot.read(entry.before) === entry.slot.read(sent)) {
          entry.before = NOTHING;
        }
      }
      return settledPart(sent);
    },
    /** One change to these places goes out. `before` and `after` are the shelf around it. */
    send(slots: readonly Slot[], before: PassportDraft, after: PassportDraft): OnAnswer {
      release(slots);
      const entries = slots.map((slot) => {
        const entry = open.get(slot.key) ?? { before, changes: [], isOver: false, slot };
        entry.changes.push(after);
        open.set(slot.key, entry);
        return entry;
      });
      return (draft, isAccepted) =>
        entries.reduce((rest, entry) => {
          const next = answerEntry(entry, after, rest, isAccepted);
          if (entry.changes.length === 0 && open.get(entry.slot.key) === entry) {
            open.delete(entry.slot.key);
          }
          return next;
        }, draft);
    },
    settledPart,
  };
}

/** The draft without what the account now holds. Anything changed since it was sent stays. */
export function withoutSent(draft: PassportDraft, sent: PassportDraft): PassportDraft {
  return slotsOf(sent).reduce(
    (rest, slot) => (slot.read(rest) === slot.read(sent) ? slot.copy(NOTHING, rest) : rest),
    draft
  );
}
