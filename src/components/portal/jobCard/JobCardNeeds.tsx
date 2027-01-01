import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import type { buildJobCardCommandCenter } from "@/lib/portal/jobCardCommandCenter";
import { dueInWords } from "@/lib/portal/jobCardListPresentation";
import { JobCardSection } from "./JobCardSection";
import type { CountList, JobCardRecord } from "./jobCardPageModel";

type JobCardModel = ReturnType<typeof buildJobCardCommandCenter>;

const TASKS_SHOWN = 8;
const META = "text-[length:var(--portal-meta-size)] tabular-nums";

/** A date and how it stands. Late is said in words; the colour only repeats it. */
function DueDate({
  date,
  settled = false,
  today,
}: {
  date: string;
  settled?: boolean;
  today: string;
}) {
  const due = settled ? null : dueInWords(date, today);
  return (
    <>
      {formatDisplayDate(date)}
      {due ? (
        <span className={due.overdue ? "font-semibold text-portal-attention" : undefined}>
          {" · "}
          {due.words}
        </span>
      ) : null}
    </>
  );
}

function NeedsList({ children, title }: { children: ReactNode; title: string }) {
  return (
    <div className="min-w-0">
      <h4 className="font-medium text-brand-dark text-sm">{title}</h4>
      {children}
    </div>
  );
}

function BlockerRow({
  count,
  label,
  onOpen,
  to,
}: {
  count: string;
  label: string;
  /** For the checklist, which is on this page. */
  onOpen?: () => void;
  to?: CountList;
}) {
  const opens = Boolean(to || onOpen);
  const content = (
    <>
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full bg-portal-attention-mark"
        />
        <span className="min-w-0">{label}</span>
      </span>
      <span
        className={`flex shrink-0 items-center gap-1 font-normal text-brand-muted ${META} ${opens ? "" : "pr-[1.125rem]"}`}
      >
        {count}
        {opens ? <ChevronRight aria-hidden="true" size={14} /> : null}
      </span>
    </>
  );
  if (to) {
    return (
      <Link
        aria-label={`${label}, ${count}. Open ${to.list} of this Job Card`}
        className="portal-record-row font-medium text-citius-blue"
        href={to.href}
        prefetch={false}
      >
        {content}
      </Link>
    );
  }
  return onOpen ? (
    <button
      className="portal-record-row font-medium text-citius-blue"
      onClick={onOpen}
      type="button"
    >
      {content}
    </button>
  ) : (
    <span className="portal-record-row text-brand-dark">{content}</span>
  );
}

/** What stops this trip and what is due next, before anything else on the page. */
export function JobCardNeeds({
  job,
  lists,
  model,
  onShowTasks,
  today,
}: {
  job: JobCardRecord;
  lists: Map<string, CountList>;
  model: JobCardModel;
  onShowTasks: () => void;
  today: string;
}) {
  const closed = job.status === "Closed";
  const { blockers, readinessSections } = model;
  // Each blocker has its own row, so this list is left to the open checklist tasks.
  const tasks = model.nextActions.filter(({ id }) => !String(id).startsWith("blocker:"));
  const hasTasks = readinessSections.some(({ key, total }) => key === "checklist" && total > 0);
  const shown = tasks.slice(0, TASKS_SHOWN);
  return (
    <JobCardSection id="needs" title="What needs doing">
      <div className="grid @2xl:grid-cols-2 gap-x-10 gap-y-6">
        <NeedsList title="Still missing">
          {blockers.length > 0 && job.travelStartDate ? (
            <p className={`mt-0.5 text-brand-muted ${META}`}>
              Before departure on{" "}
              <DueDate date={job.travelStartDate} settled={closed} today={today} />
            </p>
          ) : null}
          {blockers.length > 0 ? (
            <ul className="mt-1.5 divide-y divide-brand-border">
              {blockers.map(({ key, label }) => {
                const section = readinessSections.find((item) => item.key === key);
                return (
                  <li key={key}>
                    <BlockerRow
                      count={section ? `${section.done} of ${section.total}` : ""}
                      label={label}
                      onOpen={key === "checklist" && hasTasks ? onShowTasks : undefined}
                      to={lists.get(key)}
                    />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-1.5 text-brand-muted text-sm">Nothing is missing.</p>
          )}
        </NeedsList>
        <NeedsList title="Next actions">
          {shown.length > 0 ? (
            <ul className="mt-1.5 divide-y divide-brand-border">
              {shown.map(({ dueOn, id, label }) => (
                <li className="py-2.5" key={id}>
                  <p className="text-brand-dark text-sm">{label}</p>
                  <p className={`mt-0.5 text-brand-muted ${META}`}>
                    {dueOn ? (
                      <DueDate date={dueOn} settled={closed} today={today} />
                    ) : (
                      "No due date"
                    )}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-brand-muted text-sm">No open checklist tasks here.</p>
          )}
          {tasks.length > shown.length ? (
            <button
              className="portal-quiet-btn mt-1 -ml-[0.6rem]"
              onClick={onShowTasks}
              type="button"
            >
              {tasks.length - shown.length} more in Checklist tasks
            </button>
          ) : null}
        </NeedsList>
      </div>
    </JobCardSection>
  );
}
