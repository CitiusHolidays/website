// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { dayPlanChanges } from "@convex/lib/dayPlanChanges";
import { type RefObject, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { formatDisplayDateTime } from "@/lib/formatDate";
import { PartNotice } from "../../PartNotice";
import { PlanChanges } from "./PlanChanges";
import type { PlanEditor, PlanEditorState } from "./planEditor";
import { planDays } from "./planEdits";

/** Two people wrote the same plan. Nothing here is lost: this person chooses which version goes on. */
export function ConflictNotice({
  editing,
  editor,
  noticeRef,
  onChosen,
}: {
  editing: PlanEditorState;
  editor: PlanEditor;
  noticeRef: RefObject<HTMLDivElement | null>;
  /** A choice was made and its buttons are gone: the focus needs a place. */
  onChosen: () => void;
}) {
  const [comparing, setComparing] = useState(false);
  const { confirm } = usePortalConfirm();
  const { plan, theirs } = editing;
  if (!theirs) {
    return null;
  }
  const keepMine = () => {
    editor.keepMine();
    onChosen();
  };
  const takeTheirs = () => {
    editor.takeTheirs();
    onChosen();
  };
  if (theirs.kind === "gone") {
    const drop = async () => {
      const agreed = await confirm({
        cancelLabel: "Keep my changes",
        confirmLabel: "Drop my changes",
        losesWork: true,
        message: "Your last changes are only on this screen and go with it.",
        title: "Show the plan without your changes?",
      });
      if (agreed) {
        takeTheirs();
      }
    };
    return (
      <PartNotice
        actions={
          <>
            <button className="portal-small-btn bg-white" onClick={keepMine} type="button">
              Keep mine as a new draft
            </button>
            <button className="portal-small-btn bg-white" onClick={drop} type="button">
              Drop my changes
            </button>
          </>
        }
        ref={noticeRef}
        title="Someone else published this draft or threw it away"
        urgent
      >
        Your last changes are still here and are not saved.
      </PartNotice>
    );
  }
  const { draft } = theirs;
  return (
    <PartNotice
      actions={
        <>
          <button className="portal-small-btn bg-white" onClick={keepMine} type="button">
            Keep mine
          </button>
          <button className="portal-small-btn bg-white" onClick={takeTheirs} type="button">
            Use theirs
          </button>
          <button
            aria-expanded={comparing}
            className="portal-quiet-btn text-sm!"
            onClick={() => setComparing(!comparing)}
            type="button"
          >
            {comparing ? "Hide what differs" : "See what differs"}
          </button>
        </>
      }
      ref={noticeRef}
      title={`${draft.updatedByName ?? "Someone else"} changed this plan`}
      urgent
    >
      <p>
        Theirs was saved {formatDisplayDateTime(draft.updatedAt)}. Yours is still here and is not
        saved. After "Use theirs", one step back brings yours again.
      </p>
      {comparing ? (
        <div className="mt-2 rounded-lg bg-white px-3">
          <p className="pt-3 text-[length:var(--portal-meta-size)] text-brand-muted">
            Theirs crossed out, yours in bold
          </p>
          <PlanChanges
            changes={dayPlanChanges(draft, { days: planDays(plan), title: plan.title })}
          />
        </div>
      ) : null}
    </PartNotice>
  );
}
