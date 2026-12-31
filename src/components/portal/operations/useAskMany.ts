import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { ASKS_ABOVE } from "./manyChange";

/** Asks before a press changes more than a few people. The title and the message say how many. */
export function useAskMany() {
  const { confirm } = usePortalConfirm();
  return async (
    people: number,
    question: { confirmLabel: string; message: string; title: string }
  ) => people <= ASKS_ABOVE || (await confirm(question));
}
