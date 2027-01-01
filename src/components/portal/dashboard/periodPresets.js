import { indiaCalendarDate, shiftCalendarDate } from "@convex/crm/referenceTimePolicy";

/** Both presets end on today in India, so they hold between midnight and 05:30 there as well. */
export const PERIOD_PRESETS = [
  {
    id: "30d",
    label: "30d",
    range: (today) => ({ from: shiftCalendarDate(today, -30), to: today }),
  },
  {
    id: "mtd",
    label: "This month",
    range: (today) => ({ from: `${today.slice(0, 7)}-01`, to: today }),
  },
];

export const presetRange = (preset) => preset.range(indiaCalendarDate(Date.now()));

export function getDashboardPeriodPresetId(dateRange) {
  if (!(dateRange?.from || dateRange?.to)) {
    return "all";
  }
  return PERIOD_PRESETS.find((preset) => {
    const { from, to } = presetRange(preset);
    return dateRange?.from === from && dateRange?.to === to;
  })?.id;
}
