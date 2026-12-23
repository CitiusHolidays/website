// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Redo2, Undo2 } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent } from "react";
import { VersionLine } from "../../PlanVersions";
import type { ServerPlan } from "./planDesk";
import type { PlanEditor } from "./planEditor";
import { findStop, planProblems } from "./planEdits";
import { keepTheirOwn, listNames, plural, readersOf } from "./planWords";
import type { ShownPlan } from "./shownPlan";

const LINE = "flex flex-wrap items-center gap-x-4 gap-y-1 text-brand-muted text-sm";
const verb = (count: number | null, one: string, many: string) => (count === 1 ? one : many);

interface StatusProps {
  onReview: () => void;
  onStart: () => void;
  plans: readonly ServerPlan[];
  shown: ShownPlan;
}

function FollowsTrip({ onStart, plans, shown: { server } }: Omit<StatusProps, "onReview">) {
  const count = server.travellerCount;
  return (
    <div className={LINE}>
      <p>
        {readersOf(server, plans)} {verb(count, "reads", "read")} the trip's plan and{" "}
        {verb(count, "gets", "get")} every new version of it.
      </p>
      <button className="portal-quiet-btn -ml-[0.6rem] text-sm!" onClick={onStart} type="button">
        Start a plan for {server.groupCode}
      </button>
    </div>
  );
}

function GroupsOwn({
  plans,
  review,
  shown: { changes, server },
}: Pick<StatusProps, "plans" | "shown"> & { review: ReactNode }) {
  const readers = `${readersOf(server, plans)} ${verb(server.travellerCount, "reads", "read")}`;
  return (
    <div className={LINE}>
      <p>
        {server.published
          ? `${readers} this plan, version ${server.published.version}. ${keepTheirOwn(server, plans)}`
          : `${readers} the trip's plan until you publish this one.`}{" "}
        "Trip" beside a stop is what the trip's own plan says.
        {changes
          ? ` This draft changes ${changes.length > 0 ? plural(changes.length, "thing") : "nothing yet"}.`
          : ""}
      </p>
      {review}
    </div>
  );
}

/** Where the days of a plan nobody has written in yet come from. */
function daysFrom({ editing, plan: { days } }: ShownPlan) {
  if (editing?.draft || editing?.unsaved) {
    return "";
  }
  return days.length > 0
    ? ` The ${plural(days.length, "day")} below ${verb(days.length, "comes", "come")} from the travel dates.`
    : " The Job Card has no travel dates yet, so add the days yourself.";
}

function NothingPublished({ plans, shown }: Pick<StatusProps, "plans" | "shown">) {
  const own = plans.filter(({ published, travelBatchId }) => travelBatchId && published);
  return (
    <p className="text-brand-muted text-sm">
      {own.length > 0
        ? `Only ${listNames(own.map(({ groupCode }) => groupCode ?? ""))} can read a plan now. The others see "no plan yet".`
        : 'Travellers see "no plan yet".'}
      {daysFrom(shown)}
    </p>
  );
}

/** What travellers read now, in one line, and the step that belongs to it. */
export function PlanStatus({ onReview, onStart, plans, shown }: StatusProps) {
  const { changes, editing, follows, server, text } = shown;
  if (follows) {
    return <FollowsTrip onStart={onStart} plans={plans} shown={shown} />;
  }
  const review = changes?.length ? (
    <button className="portal-quiet-btn -ml-[0.6rem] text-sm!" onClick={onReview} type="button">
      See what changed
    </button>
  ) : null;
  if (server.travelBatchId) {
    return <GroupsOwn plans={plans} review={review} shown={shown} />;
  }
  if (!server.published) {
    return <NothingPublished plans={plans} shown={shown} />;
  }
  return (
    <VersionLine
      action={review}
      changes={editing && text === null ? (changes?.length ?? null) : null}
      published={{ at: server.published.updatedAt, version: server.published.version }}
    />
  );
}

const TEXT_FIELD = "input, textarea, select, [contenteditable='true']";

/** One step back and forward. The keys work too, except in a field, which has its own. */
export function UndoButtons({ editor, shown }: { editor: PlanEditor; shown: ShownPlan }) {
  const canUndo = shown.editing?.canUndo ?? false;
  const canRedo = shown.editing?.canRedo ?? false;
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    const { target } = event;
    const busy =
      target instanceof Element && (target.matches(TEXT_FIELD) || target.closest("[role=dialog]"));
    if (busy || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") {
      return;
    }
    event.preventDefault();
    if (event.shiftKey) {
      editor.redo();
    } else {
      editor.undo();
    }
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  return (
    <div className="flex">
      <button
        aria-label="Undo"
        className="portal-record-icon-btn"
        disabled={!canUndo}
        onClick={editor.undo}
        title="Undo"
        type="button"
      >
        <Undo2 aria-hidden size={18} />
      </button>
      <button
        aria-label="Redo"
        className="portal-record-icon-btn"
        disabled={!canRedo}
        onClick={editor.redo}
        title="Redo"
        type="button"
      >
        <Redo2 aria-hidden size={18} />
      </button>
    </div>
  );
}

/** Why the last save did not work, with the way to put it right. The text itself is still on screen. */
export function SaveTrouble({
  editor,
  onOpenStop,
  openStopId,
  shown,
}: {
  editor: PlanEditor;
  onOpenStop: (dayKey: string, stopId: string) => void;
  openStopId: string | null;
  shown: ShownPlan;
}) {
  const { editing, plan } = shown;
  if (!editing?.problem || editing.theirs) {
    return null;
  }
  const wrong = planProblems(plan).at(0);
  if (!wrong) {
    return (
      <p className={`${LINE} text-brand-dark!`}>
        Your changes are still here.
        <button
          className="portal-quiet-btn -ml-[0.6rem] text-sm!"
          onClick={() => {
            editor.flush();
          }}
          type="button"
        >
          Save again
        </button>
      </p>
    );
  }
  const found = findStop(plan, wrong.stopId);
  return found && wrong.stopId !== openStopId ? (
    <p className={`${LINE} text-brand-dark!`}>
      {found.stop.place || "A new stop"} on {found.day.title || "another day"} is not finished, and
      nothing is saved until it is.
      <button
        className="portal-quiet-btn -ml-[0.6rem] text-sm!"
        onClick={() => onOpenStop(found.day.key, wrong.stopId)}
        type="button"
      >
        Open it
      </button>
    </p>
  ) : null;
}
