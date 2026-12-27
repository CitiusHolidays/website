import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import type { PassportCheckStatus } from "@/lib/portal/passportCheck";
import type { PortalPassportTravellerRow } from "../portalViewTypes";
import {
  type CheckTraveller,
  openProblem,
  orderAfter,
  type PassportCheck,
  type PassportDraft,
  waitingForCheck,
} from "./passportCheckPresentation";
import { loadPassportScan, type PassportScanFile } from "./passportCheckScan";

export type PassportCheckScan =
  | { file: PassportScanFile; objectUrl: string; status: "ready" }
  | { message: string; status: "failed" }
  | { status: "loading" }
  | { status: "none" };

/** One press of Check details, from the wait for the server to the decision. */
export interface PassportCheckOpening {
  /** Set once a decision is saved. The details are dropped at the same moment. */
  decided: Exclude<PassportCheckStatus, "pending"> | null;
  details: PassportCheck | null;
  /** What the person had typed before the passport changed under them. */
  earlier?: Partial<PassportDraft>;
  /** Why the details did not open. */
  error: string;
  /** Tells one press from the next, also for the same traveller. */
  id: number;
  scan: PassportCheckScan;
  traveller: { fullName: string; id: string };
}

const NO_SCAN: PassportCheckScan = { status: "none" };

/** Stops the scan that is on its way, and frees the one on screen. */
interface ScanWork {
  controller: AbortController;
  objectUrl: string | null;
}

function endScan(work: ScanWork | null) {
  work?.controller.abort();
  if (work?.objectUrl) {
    URL.revokeObjectURL(work.objectUrl);
  }
}

/**
 * The passport check of a list. Opening one writes an access record, so it happens in the handler of
 * the person's press and nowhere else: not on render, on hover or by a retry of its own. The details
 * live in this state alone, and closing, deciding or going on drops them with the scan.
 */
export function usePassportCheck(travellers: readonly PortalPassportTravellerRow[] | undefined) {
  const openPassportCheck = useMutation(api.crm.passportCheck.openPassportCheck);
  const [opening, setOpening] = useState<PassportCheckOpening | null>(null);
  /** Where the list stood at the first press, and who was opened since. */
  const [round, setRound] = useState<{ order: string[]; seen: Set<string> }>({
    order: [],
    seen: new Set(),
  });
  const lastIdRef = useRef(0);
  const scanWorkRef = useRef<ScanWork | null>(null);
  useEffect(() => () => endScan(scanWorkRef.current), []);

  const rows: CheckTraveller[] = (travellers ?? []).map((row) => ({
    fullName: row.fullName,
    id: String(row.id),
    passportCheckStatus: row.passportCheckStatus,
    passportStatus: row.passportStatus,
  }));
  const waiting = waitingForCheck(rows, round.order, round.seen);

  const update = (id: number, change: Partial<PassportCheckOpening>) =>
    setOpening((current) => (current?.id === id ? { ...current, ...change } : current));

  const startWork = () => {
    endScan(scanWorkRef.current);
    const work: ScanWork = { controller: new AbortController(), objectUrl: null };
    scanWorkRef.current = work;
    return work;
  };

  const showScan = async (id: number, travellerId: string, work: ScanWork) => {
    update(id, { scan: { status: "loading" } });
    const answer = await loadPassportScan(travellerId, work.controller.signal).catch(() => null);
    if (!answer || work.controller.signal.aborted) {
      return;
    }
    if (answer.status === "failed") {
      update(id, { scan: answer });
      return;
    }
    const { bytes, mimeType } = answer.file;
    work.objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    update(id, { scan: { ...answer, objectUrl: work.objectUrl } });
  };

  const openTraveller = async (
    traveller: PassportCheckOpening["traveller"],
    earlier?: Partial<PassportDraft>
  ) => {
    lastIdRef.current += 1;
    const id = lastIdRef.current;
    const work = startWork();
    setOpening({
      decided: null,
      details: null,
      earlier,
      error: "",
      id,
      scan: NO_SCAN,
      traveller: { fullName: traveller.fullName, id: traveller.id },
    });
    let details: PassportCheck;
    try {
      details = await openPassportCheck({ travellerId: traveller.id });
    } catch (error) {
      update(id, { error: openProblem(error) });
      return;
    }
    if (work.controller.signal.aborted) {
      return;
    }
    // The list can still have the name from before a change; the window has the one that is decided on.
    update(id, { details, traveller: { fullName: details.fullName, id: traveller.id } });
    if (details.hasScan) {
      await showScan(id, traveller.id, work);
    }
  };

  const start = (row: PortalPassportTravellerRow) => {
    const id = String(row.id);
    setRound({
      order: orderAfter(
        rows.map((one) => one.id),
        id
      ),
      seen: new Set([id]),
    });
    return openTraveller({ fullName: row.fullName, id });
  };
  const [next] = waiting;
  const openNext = async () => {
    if (next) {
      setRound(({ order, seen }) => ({ order, seen: new Set(seen).add(next.id) }));
      await openTraveller(next);
    }
  };
  const openAgain = async (earlier?: Partial<PassportDraft>) => {
    if (opening) {
      await openTraveller(opening.traveller, earlier);
    }
  };
  const retryScan = async () => {
    if (opening) {
      await showScan(opening.id, opening.traveller.id, startWork());
    }
  };
  const failScan = (message: string) => {
    if (opening) {
      update(opening.id, { scan: { message, status: "failed" } });
    }
  };
  const finish = (decided: PassportCheckOpening["decided"]) => {
    endScan(scanWorkRef.current);
    scanWorkRef.current = null;
    if (opening) {
      update(opening.id, { decided, details: null, earlier: undefined, scan: NO_SCAN });
    }
  };
  const close = () => {
    endScan(scanWorkRef.current);
    scanWorkRef.current = null;
    setOpening(null);
  };

  return {
    close,
    failScan,
    finish,
    next: next ?? null,
    openAgain,
    opening,
    openNext,
    retryScan,
    start,
    waitingCount: waiting.length,
  };
}

export type PassportCheckRun = ReturnType<typeof usePassportCheck>;
