import type { DayPlanStop } from "@convex/lib/dayPlan";
import type { StopProblem } from "./planEdits";
import type { PlanMarks } from "./planWords";

export interface StopMark {
  /** Something to put right, not only something that changed. */
  attention: boolean;
  words: string;
}

/** The word beside a stop: first what needs putting right, then how it differs. */
export function stopMark(
  stop: DayPlanStop,
  {
    late,
    marks,
    problems,
  }: { late: ReadonlySet<string>; marks: PlanMarks; problems: readonly StopProblem[] }
): StopMark | null {
  if (problems.some(({ stopId }) => stopId === stop.id)) {
    return { attention: true, words: "Not finished" };
  }
  if (late.has(stop.id)) {
    return { attention: true, words: "Out of order" };
  }
  const words = marks.stops.get(stop.id);
  return words ? { attention: false, words } : null;
}
