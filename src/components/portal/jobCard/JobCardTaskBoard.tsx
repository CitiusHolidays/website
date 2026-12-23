// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { CheckCircle2, Circle } from "lucide-react";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDate } from "@/lib/formatDate";
import { dueInWords } from "@/lib/portal/jobCardListPresentation";
import { JobCardSection } from "./JobCardSection";
import type { JobCardPayload } from "./jobCardPageModel";

type ChecklistTask = JobCardPayload["checklistTasks"][number];

function TaskDue({
  settled,
  task,
  today,
}: {
  settled: boolean;
  task: ChecklistTask;
  today: string;
}) {
  if (!task.dueDate) {
    return null;
  }
  const overdue = !(settled || task.completed) && dueInWords(task.dueDate, today)?.overdue;
  return (
    <>
      {` · Due ${formatDisplayDate(task.dueDate)}`}
      {overdue ? <span className="font-semibold text-portal-attention"> · Overdue</span> : null}
    </>
  );
}

/** The pre-departure checklist, done and open alike, folded until someone asks for it. */
export default function JobCardTaskBoard({
  onToggle,
  open,
  settled,
  tasks,
  today,
}: {
  onToggle: () => void;
  open: boolean;
  settled: boolean;
  tasks: readonly ChecklistTask[];
  today: string;
}) {
  const completed = tasks.filter((task) => task.completed).length;
  return (
    <JobCardSection
      action={
        tasks.length > 0 ? (
          <Button
            aria-controls="job-card-task-list"
            aria-expanded={open}
            className="portal-quiet-btn"
            onClick={onToggle}
            type="button"
          >
            {open ? "Hide tasks" : "Show tasks"}
          </Button>
        ) : null
      }
      help={`${completed} / ${tasks.length} complete`}
      id="tasks"
      title="Checklist tasks"
    >
      <ul className="grid @2xl:grid-cols-2 gap-x-10" hidden={!open} id="job-card-task-list">
        {tasks.map((task) => (
          <li
            className="flex items-start gap-3 border-brand-border border-b py-2.5"
            key={"_id" in task ? task._id : task.legacyKey}
          >
            {task.completed ? (
              <CheckCircle2
                aria-label="Done"
                className="mt-0.5 size-4 shrink-0 text-portal-success"
                role="img"
              />
            ) : (
              <Circle
                aria-label="Open"
                className="mt-0.5 size-4 shrink-0 text-brand-muted"
                role="img"
              />
            )}
            <div className="min-w-0">
              <p className="text-brand-dark text-sm">{task.title}</p>
              <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                {task.category}
                <TaskDue settled={settled} task={task} today={today} />
              </p>
            </div>
          </li>
        ))}
      </ul>
    </JobCardSection>
  );
}
