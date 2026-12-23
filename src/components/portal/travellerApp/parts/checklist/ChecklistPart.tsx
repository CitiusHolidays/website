// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useState } from "react";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { PartFrame } from "../../PartFrame";
import { PartNotice, PartWaiting } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { ItemsPage } from "./ItemsPage";
import { Overview } from "./Overview";
import { TravellersPage } from "./TravellersPage";
import { useChecklist } from "./useChecklist";
import { useItemDesk } from "./useItemDesk";

/**
 * The trip's checklist. Beside the list of parts it says how far each item is; with the page to
 * itself it is the travellers by item, or the items being written. What is written lives here, above
 * all of them, so turning a phone or going back to the list loses nothing.
 */
export default function ChecklistPart() {
  const { jobCardId, page } = usePartPlace();
  const [editing, setEditing] = useState(false);
  const { list, order, orderRefused, progress, refused } = useChecklist(jobCardId, {
    editing,
    page,
  });
  const desk = useItemDesk(jobCardId, list);
  const { report } = useUnsavedChangesGuard({
    busy: () => desk.saving,
    close: desk.drop,
    unsaved: desk.unsaved,
  });
  if (!list) {
    return (
      <PartFrame>
        {refused ? (
          <PartNotice title="This checklist cannot be read">
            It covers the whole trip, so it is open to people who work on the whole Job Card.
          </PartNotice>
        ) : (
          <PartWaiting />
        )}
      </PartFrame>
    );
  }
  if (!page) {
    return <Overview desk={desk} list={list} onEdit={() => setEditing(true)} progress={progress} />;
  }
  if (list.published && !editing) {
    return (
      <TravellersPage
        desk={desk}
        list={list}
        onEdit={() => setEditing(true)}
        order={order}
        orderRefused={orderRefused}
      />
    );
  }
  return (
    <ItemsPage
      desk={desk}
      list={list}
      onClose={list.published ? () => setEditing(false) : null}
      refused={refused}
      report={report}
      travelling={progress?.travellerCount ?? null}
    />
  );
}
