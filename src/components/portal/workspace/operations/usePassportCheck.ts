import { api } from "@convex/_generated/api";
import { useAction, useMutation } from "convex/react";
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
import { loadDrivePicture, loadPassportScan, type PassportScanFile } from "./passportCheckScan";
import { sendPassportPicture } from "./sendPassportPicture";

export type PassportCheckScan =
  | { file: PassportScanFile; objectUrl: string; status: "ready" }
  | { message: string; status: "failed" }
  /** There is no picture to show, and another try would not find one. */
  | { message: string; status: "missing" }
  | { status: "loading" }
  | { status: "none" };

/** Whether there is a picture to compare with, on screen or on its way. */
export const hasPicture = ({ status }: PassportCheckScan) =>
  status !== "none" && status !== "missing";

/** What the reader made of a picture that was uploaded in this window. */
export type PictureReading =
  | { fields: PassportCheck["fields"]; status: "read"; warnings: PassportCheck["warnings"] }
  | { status: "reading" }
  | { status: "unread" };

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
  /** Set once a picture was uploaded here. */
  reading: PictureReading | null;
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
  const getPicture = useAction(api.crm.tripPassportActions.getPicture);
  const readPicture = useAction(api.crm.tripPassportActions.readTravellerPicture);
  const [opening, setOpening] = useState<PassportCheckOpening | null>(null);
  /** Where the list stood at the first press, and who was opened since. */
  const [round, setRound] = useState<{ order: string[]; seen: Set<string> }>({
    order: [],
    seen: new Set(),
  });
  const lastIdRef = useRef(0);
  const scanWorkRef = useRef<ScanWork | null>(null);
  const isShownRef = useRef(false);
  useEffect(() => {
    isShownRef.current = true;
    return () => {
      isShownRef.current = false;
      // In development React takes the window away and puts it back at once. The press goes on then: a
      // second one would write a second access record.
      queueMicrotask(() => {
        if (!isShownRef.current) {
          endScan(scanWorkRef.current);
        }
      });
    };
  }, []);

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

  const showScan = async (
    id: number,
    { hasScan, travellerId }: Pick<PassportCheck, "hasScan" | "travellerId">,
    work: ScanWork
  ) => {
    update(id, { scan: { status: "loading" } });
    const answer = await (hasScan
      ? loadPassportScan(travellerId, work.controller.signal)
      : loadDrivePicture(() => getPicture({ of: { kind: "traveller", travellerId } }))
    ).catch(() => null);
    if (!answer || work.controller.signal.aborted) {
      return;
    }
    if (answer.status !== "ready") {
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
      reading: null,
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
    if (details.hasScan || details.driveFileId) {
      await showScan(id, details, work);
    }
  };

  /**
   * Keeps a picture for the traveller on screen, shows it, and has it read. The window stays open
   * and so does everything typed: only what is blank is filled in. Returns what went wrong.
   */
  const addPicture = async (file: File) => {
    if (!opening) {
      return "";
    }
    const { id, traveller } = opening;
    const problem = await sendPassportPicture(file, traveller.id);
    if (problem || lastIdRef.current !== id) {
      return problem;
    }
    let details: PassportCheck;
    try {
      // The picture is a change of the passport, so the decision has to name the new revision.
      details = await openPassportCheck({ travellerId: traveller.id });
    } catch (error) {
      return openProblem(error);
    }
    if (lastIdRef.current !== id) {
      return "";
    }
    update(id, { details, reading: { status: "reading" } });
    const read = readPicture({ travellerId: traveller.id }).catch(() => null);
    await showScan(id, details, startWork());
    const answer = await read;
    update(id, {
      reading:
        answer?.status === "read"
          ? { fields: answer.fields, status: "read", warnings: answer.warnings }
          : { status: "unread" },
    });
    return "";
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
    if (opening?.details) {
      await showScan(opening.id, opening.details, startWork());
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
    lastIdRef.current += 1;
    setOpening(null);
  };

  return {
    addPicture,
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
