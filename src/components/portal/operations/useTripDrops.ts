import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { authClient } from "@/lib/auth-client";
import { mapMutationError } from "@/lib/portal/runMutation";
import { type Departure, tripKey } from "@/lib/portal/tripNeeds";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { changeLostFiles, type LostFile, useLostFiles, withoutNames } from "./lostFiles";

const AREA = "/portal/operations";
const FILES_AT_ONCE = 4;
const MAX_BYTES = 10 * 1024 * 1024;
const TOO_BIG = "This file is over 10 MB. Add a smaller one.";
const NOT_ARRIVED = "The file did not arrive. Check the connection and try again.";
const STOPPED = "The window was closed before it was in. Add it again.";
/** The pause before each repeat. Repeating is always safe: the same file is taken once. */
const PAUSES_MS = [500, 1500, 4000, 8000];
const TRAILING_SLASH = /\/$/;

export interface UnsentFile {
  canRetry: boolean;
  file: File;
  id: string;
  why: string;
}
export interface TripDrop {
  sent: number;
  total: number;
  /** Kept with their names until they are in, or taken away. The names never leave this browser. */
  unsent: readonly UnsentFile[];
  /** The ones on their way now. */
  waiting: ReadonlySet<string>;
}
export interface TripDrops {
  add: (trip: Departure, files: readonly File[], travelBatchId?: string) => Promise<void>;
  /** Files of an earlier visit that did not get in. Only their names are left. */
  lost: (trip: Departure) => readonly LostFile[];
  of: (trip: Departure) => TripDrop | undefined;
  remove: (trip: Departure, id: string) => void;
}

interface Dropped {
  file: File;
  id: string;
}

const forgetLostFile = (trip: string, id: string) =>
  changeLostFiles(trip, (list) => list.filter((one) => one.id !== id));

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

type Answer = { status: "again" | "token" } | { status: "refused"; why: string } | { status: "in" };

async function sendOnce(file: File, dropId: string): Promise<Answer> {
  const { data } = await authClient.convex.token();
  const site = (process.env.NEXT_PUBLIC_CONVEX_SITE_URL ?? "").replace(TRAILING_SLASH, "");
  const response = await fetch(`${site}/portal/trip-passports`, {
    body: file,
    headers: {
      Authorization: `Bearer ${data?.token ?? ""}`,
      "Content-Type": "application/octet-stream",
      "X-Drop-Id": dropId,
    },
    method: "POST",
  });
  if (response.ok) {
    return { status: "in" };
  }
  if (response.status === 401) {
    return { status: "token" };
  }
  if (response.status >= 500) {
    return { status: "again" };
  }
  const answer: object | null = await response.json().catch(() => null);
  const why =
    isRuntimeObject(answer) && "message" in answer && isRuntimeString(answer.message)
      ? answer.message
      : NOT_ARRIVED;
  return { status: "refused", why };
}

/** Sends one file, again after a growing pause while the line or the server is busy. */
async function sendFile(file: File, dropId: string) {
  if (file.size > MAX_BYTES) {
    return { canRetry: false, why: TOO_BIG };
  }
  for (const pause of [0, ...PAUSES_MS]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each try waits for the one before it.
    await wait(pause);
    const answer = await sendOnce(file, dropId).catch((): Answer => ({ status: "again" }));
    if (answer.status === "in") {
      return null;
    }
    if (answer.status === "refused") {
      return { canRetry: false, why: answer.why };
    }
  }
  return { canRetry: true, why: NOT_ARRIVED };
}

const NOTHING: TripDrop = { sent: 0, total: 0, unsent: [], waiting: new Set() };

/**
 * Sends dropped passports, a few at a time. It lives above the pages of the area, so the person can
 * open something else while the files go.
 */
export function useTripDrops(): TripDrops {
  const startDrop = useMutation(api.crm.tripPassports.startDrop);
  const endDrop = useMutation(api.crm.tripPassports.endDrop);
  const [drops, setDrops] = useState<Readonly<Record<string, TripDrop>>>({});
  const lostFiles = useLostFiles();
  /** The drops on their way. Leaving stops them: what has not started is not sent. */
  const running = useRef(new Set<{ stopped: boolean }>());
  const stopAll = () => {
    for (const run of running.current) {
      run.stopped = true;
    }
    running.current.clear();
    setDrops((all) =>
      Object.fromEntries(
        Object.entries(all).map(([key, drop]) => [
          key,
          { ...drop, sent: 0, total: 0, waiting: new Set<string>() },
        ])
      )
    );
  };
  // Another page of the area lets the files go on; leaving the area or closing the window stops them.
  useUnsavedChangesGuard({
    close: stopAll,
    leaves: (to) => !to.pathname.startsWith(AREA),
    question: {
      cancelLabel: "Stay",
      confirmLabel: "Leave",
      message: "Those that are not in yet do not arrive. You would have to add them again.",
      title: "Passports are still being sent. Leave now?",
    },
    unsaved: Object.values(drops).some(({ total }) => total > 0),
  });
  const change = (key: string, next: (drop: TripDrop) => TripDrop) =>
    setDrops((all) => ({ ...all, [key]: next(all[key] ?? NOTHING) }));

  const add: TripDrops["add"] = async (trip, files, travelBatchId) => {
    const key = tripKey(trip);
    const dropped = files.map((file) => ({ file, id: crypto.randomUUID() }));
    const at = Date.now();
    const run = { stopped: false };
    running.current.add(run);
    const finish = () => {
      if (running.current.delete(run)) {
        change(key, (drop) => ({ ...drop, sent: 0, total: 0, waiting: new Set() }));
      }
    };
    // Named from the start, so that a closed window leaves the names of those that were not in yet.
    changeLostFiles(key, (list) => [
      ...withoutNames(
        list,
        files.map(({ name }) => name)
      ),
      ...dropped.map(({ file, id }) => ({ at, id, name: file.name, trip: key, why: STOPPED })),
    ]);
    const notSent = ({ file, id }: Dropped, canRetry: boolean, why: string) => {
      if (run.stopped) {
        return;
      }
      changeLostFiles(key, (list) => list.map((one) => (one.id === id ? { ...one, why } : one)));
      change(key, (drop) => ({ ...drop, unsent: [...drop.unsent, { canRetry, file, id, why }] }));
    };
    change(key, (drop) => ({
      ...drop,
      sent: 0,
      total: files.length,
      waiting: new Set(dropped.map(({ id }) => id)),
    }));
    let dropId: Id<"tripPassportDrops">;
    try {
      ({ dropId } = await startDrop({
        clientDropId: crypto.randomUUID(),
        fileCount: files.length,
        jobCardId: trip.jobCardId,
        travelBatchId: travelBatchId || undefined,
      }));
    } catch (error) {
      const why = mapMutationError(error, NOT_ARRIVED);
      for (const one of dropped) {
        notSent(one, true, why);
      }
      finish();
      return;
    }
    const waiting = [...dropped];
    const sendNext = async () => {
      for (let one = waiting.shift(); one && !run.stopped; one = waiting.shift()) {
        const { file, id } = one;
        // biome-ignore lint/performance/noAwaitInLoops: Four of these run side by side; each sends one file at a time.
        const problem = await sendFile(file, dropId);
        if (problem) {
          notSent(one, problem.canRetry, problem.why);
        } else {
          forgetLostFile(key, id);
        }
        if (!run.stopped) {
          change(key, (drop) => ({ ...drop, sent: drop.sent + 1 }));
        }
      }
    };
    await Promise.all(Array.from({ length: FILES_AT_ONCE }, sendNext));
    // The server closes a drop by itself after a while, so a failure here loses nothing.
    await endDrop({ dropId }).catch(() => undefined);
    finish();
  };
  return {
    add,
    lost: (trip) => {
      const { unsent, waiting } = drops[tripKey(trip)] ?? NOTHING;
      return lostFiles.filter(
        ({ id, trip: of }) =>
          of === tripKey(trip) && !(waiting.has(id) || unsent.some((file) => file.id === id))
      );
    },
    of: (trip) => drops[tripKey(trip)],
    remove: (trip, id) => {
      forgetLostFile(tripKey(trip), id);
      change(tripKey(trip), (drop) => ({
        ...drop,
        unsent: drop.unsent.filter((file) => file.id !== id),
      }));
    },
  };
}
