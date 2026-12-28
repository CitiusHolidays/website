import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction } from "convex/react";
import { useRef, useState } from "react";
import type {
  PassengerExportKind,
  PassengerExportPassportCounts,
} from "@/lib/portal/passengerExportContract";

export type PassengerExportCountState =
  | { counts: PassengerExportPassportCounts; status: "ready" }
  | { status: "failed" }
  | { status: "loading" }
  | { status: "none" };

/**
 * How ready the chosen Job Card's passports are. `countFor` runs in the handler of the person's
 * choice; the newest choice wins, so a slow answer for an earlier Job Card is dropped.
 */
export function usePassengerExportCounts(exportKind: PassengerExportKind) {
  const countPassports = useAction(api.crm.importActions.countPassengerExportPassports);
  const [state, setState] = useState<PassengerExportCountState>({ status: "none" });
  const newestRequestRef = useRef(0);

  const forget = () => {
    newestRequestRef.current += 1;
    setState({ status: "none" });
  };
  const countFor = async (jobCardId: Id<"jobCards">) => {
    newestRequestRef.current += 1;
    const request = newestRequestRef.current;
    setState({ status: "loading" });
    let answer: PassengerExportCountState;
    try {
      answer = { counts: await countPassports({ exportKind, jobCardId }), status: "ready" };
    } catch {
      answer = { status: "failed" };
    }
    if (request === newestRequestRef.current) {
      setState(answer);
    }
  };

  return { countFor, forget, state };
}
