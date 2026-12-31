import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { fullDay } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";

/**
 * Asks before a trip gets an end date that is over already. A year typed wrong would otherwise start
 * the clean-up of an old trip: its passports are deleted that night. Answers whether to save.
 */
export function useDatesQuestion() {
  const { today } = useOperations();
  const { confirm } = usePortalConfirm();
  return async (end: string, endBefore: string, form: HTMLFormElement) => {
    if (!end || end === endBefore || end >= today) {
      return true;
    }
    // The question gives the focus back to where it was, so a "No" goes on in the field.
    form.querySelector<HTMLElement>('input[data-field-key="travelEndDate"]')?.focus();
    return await confirm({
      cancelLabel: "No, change them",
      confirmLabel: "Yes, save them",
      message: `This trip would have ended on ${fullDay(end)}. Are the dates right?`,
      title: "These dates are over",
    });
  };
}
