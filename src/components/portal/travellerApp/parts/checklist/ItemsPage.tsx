// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import type { RecordAction, RecordMenuAction } from "@/components/portal/record/RecordDocument";
import { PartFrame } from "../../PartFrame";
import { PartNotice } from "../../PartNotice";
import { PlanState } from "../../PlanVersions";
import { usePartPlace } from "../../partPlace";
import { useOneRowHead } from "../photo/useOneRowHead";
import { ChecklistScreen } from "./ChecklistScreen";
import { ItemsBar } from "./ItemsBar";
import { ItemsForm, useItemsForm } from "./ItemsForm";
import type { ServerList } from "./itemEdits";
import { PublishQuestion } from "./PublishQuestion";
import { phoneGroups } from "./phoneList";
import type { ItemDesk } from "./useItemDesk";

const SMALL_BUTTON = "portal-small-btn bg-white";

/** What stands in the way of saving: another person's draft, or a trip that can no longer be read. */
function ItemNotices({
  desk,
  list,
  refused,
}: {
  desk: ItemDesk;
  list: ServerList;
  refused: boolean;
}) {
  return (
    // It stays in view: whoever writes far down the list has to see why saving stopped.
    <div className="sticky top-[calc(var(--portal-chrome-height)+0.5rem)] z-10 not-empty:mb-4 grid gap-3 bg-white lg:top-[calc(var(--portal-chrome-height)+4.5rem)]">
      {desk.clash ? (
        <PartNotice
          actions={
            <>
              <button className={SMALL_BUTTON} onClick={desk.keepMine} type="button">
                Keep mine
              </button>
              <button className={SMALL_BUTTON} onClick={desk.drop} type="button">
                Use theirs
              </button>
            </>
          }
          title={`${list.updatedByName ?? "Someone else"} changed this checklist`}
          urgent
        >
          Yours is still here and is not saved. Keeping yours replaces theirs when you save.
        </PartNotice>
      ) : null}
      {refused ? (
        <PartNotice title="This checklist can no longer be read" urgent>
          What you wrote is still here. If this goes on, open the Job Card again.
        </PartNotice>
      ) : null}
    </div>
  );
}

/** What the page's head offers: saving, publishing, and dropping a draft. */
function useHeadActions(
  desk: ItemDesk,
  whenReady: (then: () => void) => void,
  askToPublish: () => void
) {
  const { confirm } = usePortalConfirm();
  const { changed, clash, items, published, saving, unsaved } = desk;
  const second: RecordAction | null =
    unsaved && !clash
      ? {
          id: "save-draft",
          label: "Save draft",
          onSelect: () => whenReady(desk.saveDraft),
          pending: saving,
        }
      : null;
  const main: RecordAction | null =
    changed && items.length > 0 && !clash
      ? { id: "publish", label: "Publish", onSelect: () => whenReady(askToPublish) }
      : null;
  const goBack = async () => {
    if (changed && published) {
      const agreed = await confirm({
        cancelLabel: "Keep editing",
        confirmLabel: "Go back to the published list",
        losesWork: true,
        message: "What you changed since it was published goes away. Travellers see no difference.",
        title: "Drop this draft?",
      });
      if (agreed) {
        desk.edit(() => [...published]);
      }
    }
  };
  const actions: RecordMenuAction[] = [];
  if (published && changed && !clash) {
    actions.push({ id: "revert", label: "Go back to the published list", onSelect: goBack });
  }
  return { actions, main, second };
}

/** Where the list is written: its items, the phone beside them, and publishing. */
export function ItemsPage({
  desk,
  list,
  onClose,
  refused,
  report,
  travelling,
}: {
  desk: ItemDesk;
  list: ServerList;
  /** Back to the travellers. Null while there is no published list to go back to. */
  onClose: (() => void) | null;
  refused: boolean;
  report: (source: string, unsaved: boolean) => void;
  travelling: number | null;
}) {
  const { full } = usePartPlace();
  const oneRowHead = useOneRowHead();
  const [asking, setAsking] = useState(false);
  const { formRef, whenReady, ...form } = useItemsForm(desk);
  const { actions, main, second } = useHeadActions(desk, whenReady, () => setAsking(true));
  const { changed, items, save } = desk;
  const inHead = full && oneRowHead;
  return (
    <PartFrame
      actions={actions}
      help="What travellers do before they go, and what Citius does for them. One list for the whole trip."
      main={inHead ? main : null}
      phone={
        <ChecklistScreen caption="Before anything on it is done." groups={phoneGroups(items)} />
      }
      save={inHead ? save : undefined}
      second={inHead ? second : null}
      state={<PlanState reading={changed ? "draft" : "published"} />}
      tools={
        onClose ? (
          <button className="portal-small-btn" onClick={onClose} type="button">
            Back to the travellers
          </button>
        ) : undefined
      }
    >
      <ItemNotices desk={desk} list={list} refused={refused} />
      <ItemsForm desk={desk} formRef={formRef} report={report} {...form} />
      <p className="sr-only" role="status">
        {save?.kind === "saved" ? "Draft saved" : ""}
      </p>
      {inHead ? null : <ItemsBar main={main} save={save} second={second} />}
      <PublishQuestion
        desk={desk}
        onClose={() => setAsking(false)}
        onDone={() => {
          setAsking(false);
          onClose?.();
        }}
        open={asking}
        travelling={travelling}
      />
    </PartFrame>
  );
}
