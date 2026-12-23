import { doneOf, figure } from "./checklistWords";
import type { Progress } from "./useChecklist";

export type ItemCount = Progress["items"][number];

/** How many are done of those who need it. `late` is said in words as well as in amber. */
export function ItemProgress({ item, late }: { item: ItemCount; late: boolean }) {
  const needed = item.done + item.todo;
  return (
    <div className="flex items-center justify-end gap-x-5 gap-y-1">
      {late && item.todo > 0 ? <LateCount count={item.todo} /> : null}
      <div className="min-w-20 shrink-0 whitespace-nowrap text-right">
        <p className="text-brand-dark text-sm tabular-nums">{doneOf(item.done, needed)}</p>
        <ProgressBar done={item.done} needed={needed} />
      </div>
    </div>
  );
}

function LateCount({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap font-medium text-portal-attention text-sm tabular-nums">
      <span aria-hidden className="size-1.5 rounded-full bg-portal-attention-mark" />
      {figure(count)} late
    </span>
  );
}

/** A picture of the number above it, so a screen reader passes it by. */
export function ProgressBar({ done, needed }: { done: number; needed: number }) {
  return (
    <div aria-hidden className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-brand-dark/8">
      <div
        className="h-full rounded-full bg-brand-muted"
        style={{ width: `${needed > 0 ? (done / needed) * 100 : 0}%` }}
      />
    </div>
  );
}
