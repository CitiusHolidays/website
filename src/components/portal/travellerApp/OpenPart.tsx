"use client";

import { lateCodeHelp, useLateCode } from "@/components/portal/useLateCode";
import { Button } from "@/components/ui/application-button";
import { PartFrame } from "./PartFrame";
import { PartNotice, PartWaiting } from "./PartNotice";
import type { PartCode } from "./partCode";

/**
 * The open part, at once when its code is here. React holds a Suspense fallback for at least 300 ms
 * once it shows, so the wait is drawn without one. What the part itself throws goes to PartBoundary.
 */
export function OpenPart({ late, title }: { late: PartCode; title: string }) {
  const { code, outdated, status } = useLateCode(late, true);
  if (code) {
    const { default: Part } = code;
    return <Part />;
  }
  if (status !== "failed") {
    return (
      <PartFrame>
        <PartWaiting />
      </PartFrame>
    );
  }
  const { label, message, onPress } = lateCodeHelp(late, outdated);
  return (
    <PartFrame>
      <PartNotice
        actions={
          <Button className="portal-small-btn" onClick={onPress} type="button">
            {label}
          </Button>
        }
        title={`${title} could not be loaded`}
        urgent
      >
        {outdated ? message : `${message} Nothing in it was changed.`}
      </PartNotice>
    </PartFrame>
  );
}
