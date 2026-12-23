"use client";

import { catchError, type ErrorInfo } from "next/error";
import { Button } from "@/components/ui/application-button";
import { classifyPortalRouteError } from "@/lib/portal/portalRouteError";
import { PartFrame } from "./PartFrame";
import { PartNotice } from "./PartNotice";

/** One part that cannot be read must not take the Job Card and the other parts with it. */
function PartFailed({ title }: { title: string }, { error, retry }: ErrorInfo) {
  const refused = classifyPortalRouteError(error) !== "unavailable";
  const again = () => retry();
  return (
    <PartFrame>
      <PartNotice
        actions={
          refused ? null : (
            <Button className="portal-small-btn" onClick={again} type="button">
              Try again
            </Button>
          )
        }
        title={refused ? `${title} is not open to you` : `${title} could not be loaded`}
        urgent
      >
        {refused
          ? "It may have been removed, or your role does not include it."
          : "Check your connection and try again. Nothing in it was changed."}
      </PartNotice>
    </PartFrame>
  );
}

export const PartBoundary = catchError(PartFailed);
