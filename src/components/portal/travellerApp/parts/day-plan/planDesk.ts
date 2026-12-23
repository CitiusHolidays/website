import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import {
  createPlanEditor,
  type PlanEditor,
  type PlanEditorState,
  type WrittenDraft,
} from "./planEditor";
import { type Plan, planDays, planFromDates } from "./planEdits";

export type ServerPlans = FunctionReturnType<typeof api.crm.dayPlans.editor>["plans"];
/** The trip's plan, or one group's, as the server has it. */
export type ServerPlan = ServerPlans[number];

/** Names a plan on this desk: the group's id, or "trip". */
export const planKey = (plan: Pick<ServerPlan, "travelBatchId">) => plan.travelBatchId ?? "trip";

/** What is being written, by plan. Null until the server has said which plans there are. */
type Desk = Readonly<Record<string, PlanEditorState>> | null;

interface DeskOptions {
  later: (run: () => void, ms: number) => () => void;
  now: () => number;
  save: (
    travelBatchId: string | null,
    written: WrittenDraft
  ) => Promise<{ id: string; revision: number }>;
}

/**
 * The draft to write in. One from before day plans was never saved as days: it gets empty ones. Once
 * saved, a draft without days is one whose days were taken out.
 */
function draftDays({ draft, travelEndDate, travelStartDate }: ServerPlan) {
  return draft && draft.revision === 0 && draft.days.length === 0
    ? { ...draft, days: planDays(planFromDates(travelStartDate, travelEndDate)) }
    : draft;
}

/**
 * Every plan of one trip that is being written, each with its own editor. Going to another group or
 * another view leaves them all as they are; `flush` sends what still waits when the part closes.
 */
export function createPlanDesk({ later, now, save }: DeskOptions) {
  const editors = new Map<string, PlanEditor>();
  const listeners = new Set<() => void>();
  let plans: ServerPlans = [];
  let desk: Desk = null;

  const tell = () => {
    desk = Object.fromEntries([...editors].map(([key, editor]) => [key, editor.getState()]));
    for (const listener of listeners) {
      listener();
    }
  };

  const open = (plan: ServerPlan, start: Parameters<typeof createPlanEditor>[0]) => {
    const key = planKey(plan);
    const editor = createPlanEditor(start, {
      later,
      now,
      save: (written) => save(plan.travelBatchId, written),
    });
    editors.set(key, editor);
    editor.subscribe(() => {
      if (editors.get(key) !== editor) {
        return;
      }
      if (editor.getState().ended) {
        editors.delete(key);
        const latest = plans.find((other) => planKey(other) === key);
        if (latest) {
          meet(latest);
        }
      }
      tell();
    });
  };

  const meet = (plan: ServerPlan) => {
    const editor = editors.get(planKey(plan));
    const draft = draftDays(plan);
    if (editor) {
      editor.serverSent(draft);
    } else if (draft) {
      open(plan, { draft });
    } else if (!(plan.published || plan.travelBatchId)) {
      // A trip nobody has written for is ready to type into. Nothing is saved until someone does.
      open(plan, { plan: planFromDates(plan.travelStartDate, plan.travelEndDate) });
    }
  };

  return {
    /** Lets go of everything that is not on the server, in every plan here. */
    discard: () => {
      for (const editor of editors.values()) {
        if (editor.getState().unsaved) {
          editor.discard();
        }
      }
    },
    editor: (key: string) => editors.get(key) ?? null,
    flush: () => {
      for (const editor of editors.values()) {
        editor.flush();
      }
    },
    getDesk: () => desk,
    serverSent: (sent: ServerPlans) => {
      plans = sent;
      for (const plan of sent) {
        meet(plan);
      }
      tell();
    },
    /** Starts writing where there is no draft yet. `save` keeps it as a draft at once. */
    start: (plan: ServerPlan, from: Plan, { save: atOnce = false } = {}) => {
      open(plan, { plan: from, save: atOnce });
      if (atOnce) {
        editors.get(planKey(plan))?.flush();
      }
      tell();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type PlanDesk = ReturnType<typeof createPlanDesk>;
