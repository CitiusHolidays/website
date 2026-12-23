import { numberedDays } from "@convex/lib/dayPlan";
import { type DayPlanChange, dayPlanChanges } from "@convex/lib/dayPlanChanges";
import type { PlanReading } from "../../PlanVersions";
import type { SaveState } from "../../SaveText";
import type { DayPlanScreenDay } from "./DayPlanScreen";
import { planKey, type ServerPlan } from "./planDesk";
import type { PlanEditorState } from "./planEditor";
import { clockText, type Plan, planDays, planFromDays } from "./planEdits";
import { appDate, type Compared, type PlanMarks, planMarks } from "./planWords";

type States = Readonly<Record<string, PlanEditorState>>;

const NOTHING: Plan = { days: [], title: "" };
const NO_MARKS: PlanMarks = { days: new Map(), stops: new Map() };

/** One plan as it stands on screen: being written, published, or none of its own. */
export interface ShownPlan {
  /** What travellers were told about the version they read, their own group's or the trip's. */
  changeNote: string | null;
  /** What the draft changes in the published plan. Null when there is nothing to compare. */
  changes: DayPlanChange[] | null;
  /** What the marks beside its stops compare it with. */
  compared: Compared;
  /** The text this draft held before day plans. It stays beside the days until they are published. */
  draftText: string | null;
  editing: PlanEditorState | null;
  /** This group reads the trip's plan, and that is what is shown. */
  follows: boolean;
  marks: PlanMarks;
  plan: Plan;
  /** The published plan as days, when it has them. */
  published: Plan | null;
  reading: PlanReading | "none";
  server: ServerPlan;
  /** The text of a published plan from before day plans. */
  text: string | null;
}

function publishedDays({ published }: ServerPlan) {
  return published && published.text === null ? planFromDays(published) : null;
}

/** What the trip's plan is now: its draft, or else what is published. */
function currentPlan(server: ServerPlan, states: States) {
  return states[planKey(server)]?.plan ?? publishedDays(server);
}

const compare = (before: Plan, after: Plan) =>
  dayPlanChanges(
    { days: planDays(before), title: before.title },
    { days: planDays(after), title: after.title || before.title }
  );

function readingOf(editing: PlanEditorState | null, published: boolean): ShownPlan["reading"] {
  if (editing && (editing.draft || editing.unsaved || published)) {
    return "draft";
  }
  return published ? "published" : "none";
}

export function showPlan(server: ServerPlan, trip: ServerPlan, states: States): ShownPlan {
  const editing = states[planKey(server)] ?? null;
  const group = server.travelBatchId !== null;
  const follows = group && !(editing || server.published);
  const source = follows ? trip : server;
  const published = publishedDays(source);
  const plan = editing?.plan ?? published ?? NOTHING;
  const changes = editing && published ? compare(published, plan) : null;
  const tripPlan = group && !follows ? currentPlan(trip, states) : null;
  const compared = group ? "trip" : "published";
  const differences = group ? tripPlan && compare(tripPlan, plan) : changes;
  return {
    changeNote: source.published?.changeNote ?? null,
    changes,
    compared,
    draftText: (editing && server.draft?.text?.trim()) || null,
    editing,
    follows,
    marks: differences ? planMarks(differences, compared) : NO_MARKS,
    plan,
    published,
    reading: readingOf(editing, Boolean(source.published)),
    server,
    text: source.published?.text ?? null,
  };
}

export function saveState(
  editing: PlanEditorState | null,
  offline: boolean
): SaveState | undefined {
  if (!editing || editing.theirs) {
    return;
  }
  if (offline && (editing.unsaved || editing.saving)) {
    return { kind: "offline" };
  }
  if (editing.saving) {
    return { kind: "saving" };
  }
  if (editing.problem) {
    return { kind: "failed", reason: editing.problem };
  }
  if (editing.unsaved) {
    return { kind: "unsaved" };
  }
  return editing.draft && editing.savedAt ? { at: editing.savedAt, kind: "saved" } : undefined;
}

/** The days with their numbers, the way travellers and the server count them. */
export const numbered = (plan: Plan) => numberedDays(plan.days);
export type NumberedPlanDay = ReturnType<typeof numbered>[number];

/** The day that opens first: the first one that differs, or the first of the trip. */
export function firstDayKey({ marks, plan }: Pick<ShownPlan, "marks" | "plan">) {
  const days = numbered(plan);
  return (days.find(({ day }) => marks.days.has(day)) ?? days[0])?.key ?? null;
}

/** A day as the traveller's phone shows it. A stop without a name yet has nothing to show. */
export function screenDay(plan: Plan | null, dayKey: string | null): DayPlanScreenDay | null {
  const days = plan ? numbered(plan) : [];
  const day = days.find(({ key }) => key === dayKey) ?? days[0];
  return day
    ? {
        date: appDate(day.date),
        number: day.day,
        stops: day.stops
          .filter(({ place }) => place.trim())
          .map(({ endTime, id, mapPlace, meetingPoint, note, place, time }) => ({
            hasMap: Boolean(mapPlace?.trim()),
            id,
            meetingPoint: meetingPoint?.trim() || undefined,
            note: note?.trim() || undefined,
            time: clockText(time) ?? "",
            title: place,
            until: clockText(endTime) || undefined,
          })),
        title: day.title?.trim() || undefined,
      }
    : null;
}
