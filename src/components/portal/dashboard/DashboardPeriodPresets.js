"use client";

import { SEGMENT_TRACK, segmentStyle } from "@/components/portal/segmentStyle";
import { Button } from "@/components/ui/application-button";
import { getDashboardPeriodPresetId, PERIOD_PRESETS, presetRange } from "./periodPresets";

/**
 * The presets, then Custom, which shows the two dates. `custom` says whether they are shown.
 * `allTimeRef` is the button of the first one.
 */
export function DashboardPeriodPresets({ allTimeRef, custom, dateRange, onCustom, onPreset }) {
  const activeId = custom ? "custom" : getDashboardPeriodPresetId(dateRange);
  const options = [
    { id: "all", label: "All time", select: () => onPreset({ from: null, to: null }) },
    ...PERIOD_PRESETS.map((preset) => ({
      id: preset.id,
      label: preset.label,
      select: () => onPreset(presetRange(preset)),
    })),
    { expanded: custom, id: "custom", label: "Custom", select: onCustom },
  ];
  return (
    <div className={SEGMENT_TRACK}>
      {options.map(({ expanded, id, label, select }) => (
        <Button
          aria-expanded={expanded}
          aria-pressed={activeId === id}
          className={`${segmentStyle(activeId === id)} whitespace-nowrap px-3 text-sm`}
          key={id}
          onClick={select}
          ref={id === "all" ? allTimeRef : undefined}
          type="button"
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
