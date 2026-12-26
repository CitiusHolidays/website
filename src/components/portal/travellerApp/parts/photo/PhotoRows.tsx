// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { MoreHorizontal } from "lucide-react";
import { type ReactNode, type RefObject, useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { groupWords, SMALL_BUTTON, tripWords, WHOLE_TRIP } from "./photoWords";
import type { StandIn } from "./useCover";
import { TRIP, type TripPhotos } from "./usePhotoDesk";

const MENU_ITEM =
  "flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left font-medium text-sm data-[highlighted]:bg-brand-light pointer-coarse:min-h-11";

/** Whose photo it is, where it comes from, and what can be done with it. */
function PhotoRow({
  children,
  name,
  words,
}: {
  children?: ReactNode;
  name: string;
  words: string;
}) {
  return (
    <li className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-brand-border border-t py-3 first:border-t-0">
      <div className="min-w-0 flex-1 basis-40">
        <p className="break-words font-medium text-brand-dark text-sm">{name}</p>
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">{words}</p>
      </div>
      {children ? <div className="flex items-center gap-2">{children}</div> : null}
    </li>
  );
}

/** What can be done with a photo that is there. Taking it away sits last. */
function PhotoMenu({
  name,
  onChoose,
  onRemove,
  removeLabel,
}: {
  name: string;
  /** Left out where the row has the button itself. */
  onChoose?: () => void;
  onRemove: () => void;
  removeLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const label = `More actions for the photo of ${name}`;
  return (
    <PortalActionMenu
      aria-label={label}
      contentClassName="flex w-max min-w-44 flex-col gap-0.5 p-1.5"
      fitContent
      onOpenChange={setOpen}
      open={open}
      trigger={(props) => (
        <button {...props} aria-label={label} className="portal-record-icon-btn" type="button">
          <MoreHorizontal aria-hidden="true" size={16} />
        </button>
      )}
    >
      {onChoose ? (
        <button className={`${MENU_ITEM} text-brand-dark`} onClick={onChoose} type="button">
          Choose another photo
        </button>
      ) : null}
      <button className={`${MENU_ITEM} portal-record-menu-danger`} onClick={onRemove} type="button">
        {removeLabel}
      </button>
    </PortalActionMenu>
  );
}

/** The trip, then each of its groups: whose photo is whose. */
export function PhotoRows({
  busy,
  list,
  listRef,
  onChoose,
  onRemove,
  page,
  standIn,
}: {
  /** A photo is on its way: nothing else is chosen or removed meanwhile. */
  busy: boolean;
  list: TripPhotos;
  /** Takes the focus when a photo is gone. */
  listRef: RefObject<HTMLUListElement | null>;
  onChoose: (key: string) => void;
  onRemove: (key: string) => void;
  /** With the page to itself the trip's button stands here, not in the head. */
  page: boolean;
  standIn: StandIn;
}) {
  return (
    <ul aria-label="Whose photo" className="mt-4 outline-none" ref={listRef} tabIndex={-1}>
      <PhotoRow name={WHOLE_TRIP} words={tripWords(list, standIn)}>
        {list.trip && !busy ? (
          <>
            {page ? (
              <button className={SMALL_BUTTON} onClick={() => onChoose(TRIP)} type="button">
                Choose another photo
              </button>
            ) : null}
            <PhotoMenu
              name="the whole trip"
              onChoose={page ? undefined : () => onChoose(TRIP)}
              onRemove={() => onRemove(TRIP)}
              removeLabel="Remove the photo"
            />
          </>
        ) : null}
      </PhotoRow>
      {list.batches.map(({ groupCode, photo, travelBatchId }) => (
        <PhotoRow
          key={travelBatchId}
          name={groupCode}
          words={groupWords(photo !== null, list, standIn)}
        >
          {photo && !busy ? (
            <PhotoMenu
              name={groupCode}
              onChoose={() => onChoose(travelBatchId)}
              onRemove={() => onRemove(travelBatchId)}
              removeLabel={list.trip ? "Use the trip's photo" : "Remove its own photo"}
            />
          ) : null}
          {photo || busy ? null : (
            <button
              aria-label={`Give ${groupCode} its own photo`}
              className="portal-quiet-btn"
              onClick={() => onChoose(travelBatchId)}
              type="button"
            >
              Give it its own
            </button>
          )}
        </PhotoRow>
      ))}
    </ul>
  );
}
