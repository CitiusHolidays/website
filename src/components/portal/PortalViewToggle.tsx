"use client";

import { Button } from "@/components/ui/application-button";
import { SEGMENT_TRACK, SEGMENT_TRACK_PHONE_WIDE, segmentStyle } from "./segmentStyle";

/** Two or three readings of one page. Pages whose views are true tabs use PortalTabs, which looks the same. */
export function PortalViewToggle<View extends string>({
  fill = false,
  label,
  onChange,
  options,
  value,
}: {
  /** Shares a phone's width between the options, so long labels wrap instead of running off it. */
  fill?: boolean;
  label: string;
  onChange: (value: View) => void;
  options: readonly { label: string; value: View }[];
  value: View;
}) {
  return (
    <fieldset aria-label={label} className={fill ? SEGMENT_TRACK_PHONE_WIDE : SEGMENT_TRACK}>
      {options.map((option) => (
        <Button
          aria-pressed={value === option.value}
          className={`${segmentStyle(value === option.value)} ${
            fill
              ? "text-sm max-md:px-1 max-md:text-[length:var(--portal-meta-size)] max-md:leading-4 md:whitespace-nowrap md:px-3"
              : "whitespace-nowrap px-3 text-sm"
          }`}
          key={option.value}
          onClick={() => onChange(option.value)}
          type="button"
        >
          {option.label}
        </Button>
      ))}
    </fieldset>
  );
}
