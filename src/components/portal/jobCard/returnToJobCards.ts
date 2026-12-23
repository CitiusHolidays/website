import { stepsBackTo } from "@/lib/portal/portalHistoryEntry";
import { JOB_CARDS_HREF } from "./jobCardPageModel";

/** Back to the list as it was left: same filters, page and place. False when there is none to go to. */
export function goBackToList() {
  const steps = stepsBackTo(JOB_CARDS_HREF);
  if (steps === null) {
    return false;
  }
  window.history.go(steps);
  return true;
}
