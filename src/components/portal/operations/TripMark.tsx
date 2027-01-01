import { Check } from "lucide-react";
import type { TripMark as Mark } from "@/lib/portal/tripNeeds";

const MARK_CLASS = {
  act: "ops-mark-act",
  done: "ops-mark-done",
  move: "ops-mark-move",
  other: "ops-mark-wait",
  quiet: "ops-mark-wait",
  todo: "ops-mark-todo",
  wait: "ops-mark-wait",
} satisfies Record<Mark, string>;

/** The shape beside a sentence. The sentence says it all, so a screen reader hears nothing here. */
export function TripMark({ mark }: { mark: Mark }) {
  return (
    <span aria-hidden="true" className={`ops-mark ${MARK_CLASS[mark]}`}>
      {mark === "done" ? <Check size={12} strokeWidth={2.5} /> : null}
    </span>
  );
}
