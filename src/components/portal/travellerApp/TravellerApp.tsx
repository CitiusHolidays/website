"use client";

import { useEffect, useRef } from "react";
import { LeaveScope } from "@/components/portal/PortalUnsavedChanges";
import { OpenPart } from "./OpenPart";
import { PartBoundary } from "./PartBoundary";
import { PartsColumn } from "./PartsColumn";
import { PART_CODE } from "./partCode";
import { type PartPlace, PartPlaceContext } from "./partPlace";
import { type TravellerAppPartId, travellerAppPart } from "./travellerAppParts";

/**
 * The person's place moves with the page: into a part that takes it over, and back to that part's row.
 * Someone already typing in the part, whose phone was turned, stays where they are.
 */
function useFocusBetweenPages(shown: TravellerAppPartId | null) {
  const rootRef = useRef<HTMLDivElement>(null);
  const last = useRef(shown);
  useEffect(() => {
    const from = last.current;
    last.current = shown;
    const root = rootRef.current;
    const held = document.activeElement;
    if (from === shown || !root || (held !== root && root.contains(held))) {
      return;
    }
    if (shown) {
      window.scrollTo(0, 0);
      root.focus({ preventScroll: true });
    } else {
      root.querySelector<HTMLElement>(`[data-part="${from}"]`)?.focus();
    }
  }, [shown]);
  return rootRef;
}

/** What travellers see of this trip: its parts, and the one that is open with the phone it changes. */
export default function TravellerApp({
  full,
  jobCardId,
  jobCode,
  jobName,
  leavesPart,
  part,
  sideBySide,
}: Pick<PartPlace, "full" | "jobCardId" | "jobCode" | "jobName"> & {
  leavesPart: (to: URL) => boolean;
  part: TravellerAppPartId | null;
  sideBySide: boolean;
}) {
  const listShown = !full && (sideBySide || part === null);
  const rootRef = useFocusBetweenPages(listShown ? null : part);
  const title = travellerAppPart(part)?.title ?? "";
  return (
    <div
      className={`outline-none ${listShown && part ? "grid grid-cols-[14.75rem_minmax(0,1fr)] gap-8" : ""}`}
      ref={rootRef}
      tabIndex={-1}
    >
      {listShown ? (
        <div className="md:pt-4">
          <PartsColumn
            current={sideBySide ? part : null}
            jobCardId={jobCardId}
            sideBySide={sideBySide}
          />
        </div>
      ) : null}
      {part ? (
        <PartPlaceContext
          key={part}
          value={{
            full,
            jobCardId,
            jobCode,
            jobName,
            page: !listShown,
            part,
            title,
          }}
        >
          <LeaveScope leaves={leavesPart}>
            <PartBoundary title={title}>
              <OpenPart late={PART_CODE[part]} title={title} />
            </PartBoundary>
          </LeaveScope>
        </PartPlaceContext>
      ) : null}
    </div>
  );
}
