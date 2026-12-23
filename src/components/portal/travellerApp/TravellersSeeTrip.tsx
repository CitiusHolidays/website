// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useId, useState } from "react";
import {
  pilotErrorText,
  STOP_PILOT,
  useAppPilot,
  WHO_CAN_CHANGE_PILOT,
} from "@/components/portal/jobCard/useAppPilot";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { Switch } from "@/components/ui/application-switch";

const SMALL = "text-[length:var(--portal-meta-size)] leading-snug";

/**
 * Whether travellers see this trip in their app. It is the Job Card's app pilot under the name that
 * matters here: turning it on is not asked, turning it off is.
 */
export function TravellersSeeTrip({
  inNotice = false,
  jobCardId,
  using,
}: {
  /** At the foot of a notice, whose padding takes in what a finger needs below the switch. */
  inNotice?: boolean;
  jobCardId: string;
  /** How many people use the app. Undefined while it loads, null when it cannot be read. */
  using: string | null | undefined;
}) {
  const { change, pilot } = useAppPilot(jobCardId);
  const { confirm } = usePortalConfirm();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  if (!pilot) {
    return null;
  }
  const start = async () => {
    setStarting(true);
    try {
      await change(true);
    } catch (cause) {
      setError(pilotErrorText(cause));
    }
    setStarting(false);
  };
  const askToStop = () =>
    confirm({
      ...STOP_PILOT,
      losesWork: true,
      message: `Travellers no longer see this trip in their app. ${STOP_PILOT.message}`,
      onConfirm: async () => {
        try {
          await change(false);
        } catch (cause) {
          throw new Error(pilotErrorText(cause), { cause });
        }
      },
    });
  const toggle = (on: boolean) => {
    if (starting) {
      return;
    }
    setError("");
    if (on) {
      start();
    } else {
      askToStop();
    }
  };
  return (
    <div className={inNotice && !error ? "-mb-3.5" : ""} data-testid="travellers-see-trip">
      <label
        className={`flex min-h-11 items-start gap-3 ${inNotice ? "pt-1.5 pb-3.5" : "py-1"} ${pilot.canManage ? "cursor-pointer" : ""}`}
        htmlFor={id}
      >
        <Switch
          aria-busy={starting || undefined}
          aria-describedby={`${id}-more`}
          aria-labelledby={`${id}-name`}
          checked={starting || pilot.enabled}
          className="shrink-0"
          disabled={!pilot.canManage}
          id={id}
          onCheckedChange={toggle}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-brand-dark text-sm leading-6" id={`${id}-name`}>
            Travellers see this trip
          </span>
          <span className={`block text-brand-muted ${SMALL}`} id={`${id}-more`}>
            {using === null ? null : <span className="block min-h-[1lh]">{using}</span>}
            {pilot.canManage ? null : (
              <span className="mt-1 block text-pretty">{WHO_CAN_CHANGE_PILOT}</span>
            )}
          </span>
        </span>
      </label>
      {error ? (
        <p className={`mt-1 text-portal-danger ${SMALL}`} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
