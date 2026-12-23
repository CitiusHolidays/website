"use client";

import { api } from "@convex/_generated/api";
import { catchError } from "next/error";
import { useState } from "react";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PartList } from "./PartList";
import { partLines, type TravellerAppSummary, usingAppLine } from "./partLines";
import { TravellersSeeTrip } from "./TravellersSeeTrip";
import type { TravellerAppPartId } from "./travellerAppParts";

interface PartsColumnProps {
  current: TravellerAppPartId | null;
  jobCardId: string;
  sideBySide: boolean;
}

/** On a phone the switch comes first: it decides whether anything below it is seen at all. */
function Column({
  current,
  jobCardId,
  sideBySide,
  summary,
}: PartsColumnProps & { summary: TravellerAppSummary | null | undefined }) {
  const today = useActiveLocalReferenceDate(true);
  const seeTrip = (
    <TravellersSeeTrip jobCardId={jobCardId} using={summary && usingAppLine(summary)} />
  );
  return (
    <>
      {sideBySide ? null : <div className="pt-3 pb-1">{seeTrip}</div>}
      <PartList
        current={current}
        jobCardId={jobCardId}
        lines={summary && partLines(summary, today)}
      />
      {sideBySide ? (
        <div className="mt-3 border-brand-border border-t pt-3 empty:hidden">{seeTrip}</div>
      ) : null}
    </>
  );
}

function WithSummary(props: PartsColumnProps) {
  const { jobCardId } = props;
  // As the invites part asks its own list, so both leave out the same invited people.
  const [referenceNow] = useState(() => Date.now());
  const today = useActiveLocalReferenceDate(true);
  return (
    <Column
      {...props}
      summary={useTrackedQuery(api.crm.travellerAppParts.summary, {
        jobCardId,
        referenceNow,
        today,
      })}
    />
  );
}

/**
 * Someone who works on one group of a trip may open parts of it but not read the whole trip's
 * numbers. The list stays, without its lines.
 */
function WithoutSummary(props: PartsColumnProps) {
  return <Column {...props} summary={null} />;
}

const SummaryBoundary = catchError(WithoutSummary);

/** The list beside the open part, or the whole tab on a phone. Only it reads the parts' summary. */
export function PartsColumn(props: PartsColumnProps) {
  return (
    <SummaryBoundary {...props} key={props.jobCardId}>
      <WithSummary {...props} />
    </SummaryBoundary>
  );
}
