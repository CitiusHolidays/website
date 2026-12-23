// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { formatDisplayDate } from "@/lib/formatDate";
import { PartFrame } from "../../PartFrame";
import { PlanState } from "../../PlanVersions";
import { usePartPlace } from "../../partPlace";
import { travellerAppHref } from "../../travellerAppAddress";
import { goToTravellerApp } from "../../useTravellerAppAddress";
import { ChecklistScreen } from "./ChecklistScreen";
import { counted, itemLine, notNeededWords } from "./checklistWords";
import { ItemProgress } from "./ItemProgress";
import type { ServerList } from "./itemEdits";
import { phoneGroups } from "./phoneList";
import type { Progress } from "./useChecklist";
import type { ItemDesk } from "./useItemDesk";

/** Beside the list of parts: each item and how many have done it. Both doors lead to a full page. */
export function Overview({
  desk,
  list,
  onEdit,
  progress,
}: {
  desk: ItemDesk;
  list: ServerList;
  onEdit: () => void;
  progress: Progress | null | undefined;
}) {
  const { jobCardId } = usePartPlace();
  const today = useActiveLocalReferenceDate(true);
  const { changed, items, published, started } = desk;
  const openPage = () => goToTravellerApp(travellerAppHref(jobCardId, "checklist", { full: true }));
  const edit = {
    id: "edit-items",
    label: published || started ? "Edit the items" : "Write the checklist",
    onSelect: () => {
      onEdit();
      openPage();
    },
  };
  const shown = published ?? items;
  const counts = new Map(progress?.items.map((item) => [item.id, item]));
  const help = published
    ? `${counted(published.length, "item")}, published ${formatDisplayDate(list.publishedAt)}.${changed ? " A draft changes it." : ""}`
    : "What travellers do before they go, and what Citius does for them. They see nothing here until you publish.";
  return (
    <PartFrame
      help={help}
      main={published ? { id: "open", label: "Open the checklist", onSelect: openPage } : edit}
      phone={
        <ChecklistScreen
          caption={published ? "Before anything on it is done." : "Travellers do not see this yet."}
          groups={phoneGroups(shown)}
        />
      }
      second={published ? edit : null}
      state={published ? undefined : <PlanState reading={started ? "draft" : "none"} />}
    >
      <ul className="divide-y divide-brand-border">
        {shown.map((item) => {
          const count = counts.get(item.id);
          return (
            <li
              className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0"
              key={item.id}
            >
              <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
                <p className="font-medium text-brand-dark text-sm">{item.title}</p>
                <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                  {itemLine(item)}
                  {count ? notNeededWords(count.notNeeded) : ""}
                </p>
              </div>
              {count ? (
                <ItemProgress item={count} late={Boolean(item.dueDate && item.dueDate < today)} />
              ) : null}
            </li>
          );
        })}
      </ul>
    </PartFrame>
  );
}
