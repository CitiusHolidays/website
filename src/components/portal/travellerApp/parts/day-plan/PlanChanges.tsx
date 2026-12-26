import type { DayPlanChange } from "@convex/lib/dayPlanChanges";
import { type ChangeWords, changeWords } from "./planWords";

function Now({ before, now }: Pick<ChangeWords, "before" | "now">) {
  return (
    <>
      {before === null ? null : (
        <s className="text-brand-muted">
          <span className="sr-only">Was </span>
          {before}
        </s>
      )}{" "}
      {now === null ? (
        <span className="text-brand-muted">removed</span>
      ) : (
        <span className="font-semibold text-brand-dark">{now}</span>
      )}
      {before === null ? <span className="text-brand-muted"> new</span> : null}
    </>
  );
}

function ChangeList({ changes }: { changes: readonly ChangeWords[] }) {
  return (
    <ul className="divide-y divide-brand-border">
      {changes.map(({ before, id, now, what, where }) => (
        <li
          className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 text-sm"
          key={id}
        >
          <span className="min-w-0">
            <span className="block font-medium text-brand-dark [overflow-wrap:anywhere]">
              {what}
            </span>
            <span className="block text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {where}
            </span>
          </span>
          <span className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
            <Now before={before} now={now} />
          </span>
        </li>
      ))}
    </ul>
  );
}

const CELL = "py-2.5 pr-4 align-top text-left last:pr-0 [overflow-wrap:anywhere]";

function ChangeTable({ changes }: { changes: readonly ChangeWords[] }) {
  return (
    <table className="w-full table-fixed text-sm tabular-nums">
      <thead>
        <tr className="border-brand-border border-b text-[length:var(--portal-meta-size)] text-brand-muted">
          <th className={`${CELL} w-36 font-medium`}>Day</th>
          <th className={`${CELL} font-medium`}>What</th>
          <th className={`${CELL} font-medium`}>Before</th>
          <th className={`${CELL} font-medium`}>Now</th>
        </tr>
      </thead>
      <tbody>
        {changes.map(({ before, id, now, what, where }) => (
          <tr className="border-brand-border border-b" key={id}>
            <td className={`${CELL} whitespace-nowrap text-brand-muted`}>{where || "Every day"}</td>
            <td className={`${CELL} text-brand-dark`}>{what}</td>
            <td className={`${CELL} text-brand-muted`}>{before ?? "Not in the plan"}</td>
            <td
              className={`${CELL} ${now === null ? "text-brand-muted" : "font-medium text-brand-dark"}`}
            >
              {now ?? "Removed"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What differs between two plans, one line for each thing a person would name. */
export function PlanChanges({
  changes,
  table = false,
}: {
  changes: readonly DayPlanChange[];
  /** With room for it: before and now side by side. */
  table?: boolean;
}) {
  const words = changes.map(changeWords);
  return table ? <ChangeTable changes={words} /> : <ChangeList changes={words} />;
}
