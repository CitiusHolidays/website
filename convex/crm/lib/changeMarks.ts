import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { propertiesWhen } from "../../lib/runtimeValues";
import { roomKey, writtenRoom } from "./roomText";
import { isTravelling } from "./travellerCounting";

/**
 * Who changed a value of a traveller last. Every press leaves a mark on what it changed, and a way back
 * touches only what still has its own mark on top: the same value can have come from somebody else since,
 * also there and back. `patchWithE2eOwnership` sets the marks, so a sheet and a form leave one too.
 *
 * `travellers.lastChanges` holds what was there before. It never leaves the server: a screen gets
 * `pressesOf`, which are ids only.
 */
export const MARKED_FIELDS = [
  "callingStatus",
  "foodPreference",
  "going",
  "guestType",
  "paymentType",
  "room",
  "roomType",
  "travelBatchId",
  "travelHub",
  "visaStatus",
] as const;
export type MarkedField = (typeof MARKED_FIELDS)[number];

/** The days an application reached its steps, as they were before a press. */
const visaBeforeValidator = v.object({
  approvedAt: v.optional(v.number()),
  checklistSharedAt: v.optional(v.number()),
  /** There was no visa record at all. */
  isNew: v.optional(v.boolean()),
  rejectedAt: v.optional(v.number()),
  submittedAt: v.optional(v.number()),
  /** Whether a visa was needed. */
  visaRequired: v.optional(v.boolean()),
});
export type VisaBefore = Infer<typeof visaBeforeValidator>;

export const changeMarkValidator = v.object({
  at: v.number(),
  /** The value this press gave. */
  gave: v.string(),
  /** The value before it. */
  had: v.string(),
  press: v.string(),
  visa: v.optional(visaBeforeValidator),
  /** Nobody had recorded the value before it (ADR 0023). */
  wasGuess: v.optional(v.boolean()),
});
export type ChangeMark = Infer<typeof changeMarkValidator>;

type Traveller = Doc<"travellers">;

/** The press of a job of the CRM, such as automatic rooms. */
export const AUTOMATIC_PRESS = "automatic";
/** Of each value: who takes back more presses than these one after another is refused the older ones. */
const KEPT = 3;
/** A press can be taken back for a week. */
export const WAY_BACK_MS = 7 * 86_400_000;

const GUESS_OF = new Map<MarkedField, string>([
  ["foodPreference", "foodPreference"],
  ["guestType", "guestType"],
  ["paymentType", "paymentType"],
  ["roomType", "roomType"],
  ["visaStatus", "visaRequired"],
]);

const isGuess = ({ notRecordedFields }: Traveller, field: MarkedField) =>
  notRecordedFields?.some((name) => name === GUESS_OF.get(field)) ?? false;

/** Somebody who is not travelling because they dropped out at the last minute. */
export const LAST_MINUTE_DROP = "last-minute drop";

/** The value of a field as a mark holds it. A room typed on the traveller is known by its name only. */
export function markedValue(traveller: Traveller, field: MarkedField): string {
  if (field === "going") {
    return traveller.lastMinuteDrop ? LAST_MINUTE_DROP : String(isTravelling(traveller));
  }
  if (field === "room") {
    return roomKey(writtenRoom(traveller) ?? "");
  }
  return String(traveller[field] ?? "");
}

interface Chosen {
  /** For the room, which is more than its name. */
  gave?: string;
  had?: string;
  isAutomatic?: boolean;
  /** Only the text of the room follows, and nobody chose another room. */
  isSame?: boolean;
  visa?: VisaBefore;
}
interface Press {
  chosen: Map<string, Map<MarkedField, Chosen>>;
  id: string;
  isWayBack: boolean;
}
const presses = new WeakMap<object, Press>();

/** A press nobody named. No screen can take it back, so it is short and no screen is told of it. */
const UNNAMED = "~";
const newPress = () => `${UNNAMED}${crypto.randomUUID().slice(0, 13)}`;

function pressOf(ctx: MutationCtx) {
  const press = presses.get(ctx) ?? { chosen: new Map(), id: newPress(), isWayBack: false };
  presses.set(ctx, press);
  return press;
}

/** From here on the writes of this mutation belong to this press. */
export function startPress(ctx: MutationCtx, id = newPress()) {
  presses.set(ctx, { chosen: new Map(), id, isWayBack: false });
  return id;
}

/** From here on they take this press back: they leave no mark, and take its own away. */
export function startWayBack(ctx: MutationCtx, id: string) {
  presses.set(ctx, { chosen: new Map(), id, isWayBack: true });
}

/** The next write to this traveller marks this field, also when its value stays the same: it was chosen. */
export function choose(
  ctx: MutationCtx,
  travellerId: Id<"travellers">,
  field: MarkedField,
  how: Chosen = {}
) {
  const { chosen } = pressOf(ctx);
  const fields = chosen.get(travellerId) ?? new Map<MarkedField, Chosen>();
  chosen.set(travellerId, fields.set(field, how));
}

/** Whether a choice still waits for a write, which has to come then. */
export const hasChoice = (ctx: MutationCtx, travellerId: Id<"travellers">) =>
  [...(presses.get(ctx)?.chosen.get(travellerId)?.values() ?? [])].some(({ isSame }) => !isSame);

const marksOf = ({ lastChanges }: Pick<Traveller, "lastChanges">, field: MarkedField) =>
  lastChanges?.[field] ?? [];

/** What a marked value is called on the row, where that is another name. */
const ROW_NAMES = new Map<MarkedField, keyof Traveller>([
  ["going", "cancellation"],
  ["room", "hotelAllocation"],
]);

/**
 * A sheet that says the value a guest has already says it again: a press from before the sheet does not
 * take it away. Only where a press left a mark there is something to keep. `said` is what the sheet brings.
 */
export function chooseWhatIsSaidAgain(
  ctx: MutationCtx,
  traveller: Traveller,
  said: Partial<Traveller>
) {
  const after = { ...traveller, ...said };
  for (const field of MARKED_FIELDS) {
    const [last] = marksOf(traveller, field);
    // SAFETY: every other marked field is called on the row what it is called here.
    const isSaid = said[ROW_NAMES.get(field) ?? (field as keyof Traveller)] !== undefined;
    if (last && isSaid && markedValue(after, field) === markedValue(traveller, field)) {
      choose(ctx, traveller._id, field, { gave: last.gave, had: last.gave });
    }
  }
}

/** The last mark somebody left, looking past those of automatic jobs. */
const lastByStaff = (traveller: Traveller, field: MarkedField) =>
  marksOf(traveller, field).find(({ press }) => press !== AUTOMATIC_PRESS);

/**
 * The one rule of every way back: the mark this press left on the field, when nobody changed or chose it
 * since. `now` is the value of today, which has to be the one the press gave.
 */
export function isStillOf(
  traveller: Traveller,
  field: MarkedField,
  press: string,
  now = markedValue(traveller, field)
): ChangeMark | null {
  const [mark] = marksOf(traveller, field);
  return mark?.press === press && mark.gave === now ? mark : null;
}

/**
 * The same for a change for many people, which goes back for a week. Whoever got a room from staff in the
 * new group stays there.
 */
export function canGoBack(traveller: Traveller, field: MarkedField, press: string) {
  const mark = isStillOf(traveller, field, press);
  const keepsRoom = field === "travelBatchId" && lastByStaff(traveller, "room")?.press !== press;
  return keepsRoom || !mark || mark.at <= Date.now() - WAY_BACK_MS ? null : mark;
}

/** Whether an automatic job was the last to touch the room, so that no staff member chose it since. */
export const isRoomAutomatic = (traveller: Traveller) =>
  [undefined, AUTOMATIC_PRESS].includes(marksOf(traveller, "room")[0]?.press);

/** For a screen: which press can still be taken back on which value. Ids, never a value. */
export const pressesOf = (traveller: Traveller) =>
  Object.fromEntries(
    MARKED_FIELDS.flatMap((field) => {
      const press = marksOf(traveller, field)[0]?.press;
      const isNamed = press && press !== AUTOMATIC_PRESS && !press.startsWith(UNNAMED);
      return isNamed && field !== "room" && canGoBack(traveller, field, press)
        ? [[field, press]]
        : [];
    })
  );

/**
 * After a week no press goes back, so its marks go with the next write of the person. Of the room the last
 * one stays, without what was before it: an automatic change has no such end, and has to know that staff
 * decided about the room since.
 */
function withoutOld(field: string, marks: readonly ChangeMark[], now: number) {
  const fresh = marks.filter(({ at }) => at > now - WAY_BACK_MS);
  const [last] = marks;
  return field === "room" && fresh.length === 0 && last && last.press !== AUTOMATIC_PRESS
    ? [{ ...last, had: "" }]
    : fresh;
}
const isOld = (lastChanges: Traveller["lastChanges"], now: number) =>
  Object.entries(lastChanges ?? {}).some(([field, marks]) =>
    marks.some(({ at, had }, index) => {
      const isKept = field === "room" && index === 0 && had === "";
      return at <= now - WAY_BACK_MS && !isKept;
    })
  );

function marksAfter(marks: readonly ChangeMark[], next: ChangeMark, isWayBack: boolean) {
  const [last] = marks;
  if (isWayBack) {
    const own = marks.findIndex(({ press }) => press !== AUTOMATIC_PRESS);
    return marks[own]?.press === next.press ? marks.slice(own + 1) : [...marks];
  }
  // A second write of the same press: what was there before the press stays what it was.
  return last?.press === next.press
    ? [{ ...last, gave: next.gave }, ...marks.slice(1)]
    : [next, ...marks].slice(0, KEPT);
}

/** A change of a traveller with the marks it leaves. Every write of a marked field goes through this. */
export function withChangeMarks(
  ctx: MutationCtx,
  before: Traveller,
  patch: Partial<Traveller>
): Partial<Traveller> {
  const after = { ...before, ...patch };
  const { chosen, id, isWayBack } = pressOf(ctx);
  const own = chosen.get(before._id);
  chosen.delete(before._id);
  // Whoever changes group gives up the room, so the room is changed too.
  const isMoved = before.travelBatchId !== after.travelBatchId;
  const at = Date.now();
  const changed = MARKED_FIELDS.flatMap((field) => {
    const how = own?.get(field);
    const [had, gave] = [
      how?.had ?? markedValue(before, field),
      how?.gave ?? markedValue(after, field),
    ];
    const wasGuess = isGuess(before, field);
    const isChanged =
      !how?.isSame &&
      (how !== undefined ||
        had !== gave ||
        wasGuess !== isGuess(after, field) ||
        (field === "room" && isMoved));
    if (!isChanged) {
      return [];
    }
    const mark: ChangeMark = {
      at,
      gave,
      had,
      press: how?.isAutomatic ? AUTOMATIC_PRESS : id,
      ...propertiesWhen(how?.visa, () => ({ visa: how?.visa })),
      ...propertiesWhen(wasGuess, () => ({ wasGuess })),
    };
    const marks = marksAfter(marksOf(before, field), mark, isWayBack && !how?.isAutomatic);
    return [[field, marks] as const];
  });
  if (changed.length === 0 && !isOld(before.lastChanges, at)) {
    return patch;
  }
  const lastChanges = Object.fromEntries(
    Object.entries({ ...before.lastChanges, ...Object.fromEntries(changed) }).flatMap(
      ([field, marks]) => {
        const kept = withoutOld(field, marks, at);
        return kept.length > 0 ? [[field, kept]] : [];
      }
    )
  );
  return {
    ...patch,
    lastChanges: Object.keys(lastChanges).length > 0 ? lastChanges : undefined,
  };
}
