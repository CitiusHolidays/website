import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { addDays, DAYS_AHEAD, fullDay } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";

interface TripDates {
  travelEndDate: string;
  travelStartDate: string;
}

/** What is odd about new dates, or null. Dates that stay as they were are asked about once only. */
function oddDates(now: TripDates, before: TripDates, today: string) {
  const { travelEndDate: end, travelStartDate: start } = now;
  if (end && end !== before.travelEndDate && end < today) {
    return {
      field: "travelEndDate",
      message: `This trip would have ended on ${fullDay(end)}. Are the dates right?`,
      title: "These dates are over",
    };
  }
  if (start && start !== before.travelStartDate && start > addDays(today, DAYS_AHEAD)) {
    return {
      field: "travelStartDate",
      message:
        "It will not show in To do, Trips or Calendar until about a year before. Is the year right?",
      title: `This trip leaves on ${fullDay(start)}`,
    };
  }
  return null;
}

/**
 * Asks before a trip gets dates that a wrong year would give it. One that is over already would start
 * the clean-up of an old trip: its passports are deleted that night. One far away leaves every list of
 * Operations. Answers whether to save.
 */
export function useDatesQuestion() {
  const { today } = useOperations();
  const { confirm } = usePortalConfirm();
  return async (now: TripDates, before: TripDates, form: HTMLFormElement) => {
    const odd = oddDates(now, before, today);
    if (!odd) {
      return true;
    }
    // The question gives the focus back to where it was, so a "No" goes on in the field.
    form.querySelector<HTMLElement>(`input[data-field-key="${odd.field}"]`)?.focus();
    return await confirm({
      cancelLabel: "No, change them",
      confirmLabel: "Yes, save them",
      message: odd.message,
      title: odd.title,
    });
  };
}
