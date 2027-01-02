"use client";

import { api } from "@convex/_generated/api";
import { isStartedKind, type RecoveryKind } from "@convex/crm/recoveryKinds";
import { useAction, useConvexAuth, useMutation, usePaginatedQuery } from "convex/react";
import { useEffect, useEffectEvent, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { OFFLINE_MESSAGE, useOffline } from "@/components/portal/travellerApp/useOffline";
import { errorWords } from "@/lib/portal/errorWords";
import { useSignedInQuery } from "@/lib/portal/signedInQuery";
import { emailRow, type RecoveryRetry, type RecoveryRow, stuckRow } from "./recoveryWords";

const PAGE_SIZE = 50;
/** The server reads newest first and sends only what is stuck: look this far before asking. */
const LOOK_BACK = 200;

export interface RecoveryList {
  /** Older work was not looked through yet. */
  canLookBack: boolean;
  lookBack: () => void;
  looking: boolean;
  /** Undefined until the server has answered, so the page never says "nothing" too early. */
  rows: RecoveryRow[] | undefined;
}

interface ListPage<Row> {
  results: Row[];
  status: "CanLoadMore" | "Exhausted" | "LoadingFirstPage" | "LoadingMore";
}

/** The rows on screen. Once the sign-in has ended nothing is asked, and the last ones stay. */
function useKeptPage<Row>({ results, status }: ListPage<Row>, signedIn: boolean): ListPage<Row> {
  const [last, setLast] = useState({ results, status });
  if (signedIn && (last.results !== results || last.status !== status)) {
    setLast({ results, status });
  }
  return signedIn ? { results, status } : last;
}

/** How many records were looked through so far. */
function useLookedThrough(status: ListPage<unknown>["status"]) {
  // Every page asked for shows as "LoadingMore" once, so counting those counts the pages.
  const [looked, setLooked] = useState({ rows: PAGE_SIZE, status });
  if (looked.status !== status) {
    setLooked({ rows: looked.rows + (status === "LoadingMore" ? PAGE_SIZE : 0), status });
  }
  return looked.rows;
}

/** The pages of a kind: email is kept by the outbox, every other kind by `crm/recovery`. */
function useStuckPages(kind: RecoveryKind, everyones: boolean) {
  const { isAuthenticated } = useConvexAuth();
  const [referenceNow] = useState(() => Date.now());
  const isEmail = kind === "email";
  const emails = usePaginatedQuery(
    api.crm.emailRetry.listFailed,
    isAuthenticated && isEmail ? { referenceNow } : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const work = usePaginatedQuery(
    api.crm.recovery.list,
    isAuthenticated && !isEmail ? { kind, referenceNow } : "skip",
    { initialNumItems: PAGE_SIZE }
  );
  const keptEmails = useKeptPage(emails, isAuthenticated);
  const keptWork = useKeptPage(work, isAuthenticated);
  const rows = isEmail
    ? keptEmails.results.map(emailRow)
    : keptWork.results.map((item) => stuckRow(kind, item));
  const { status } = isEmail ? keptEmails : keptWork;
  const { loadMore } = isEmail ? emails : work;
  const looked = useLookedThrough(status);
  // What deleted colleagues left comes after the reader's own, so a first find does not end the search.
  const searching =
    (rows.length === 0 || (everyones && isStartedKind(kind))) &&
    status === "CanLoadMore" &&
    looked < LOOK_BACK;
  // It asks the server for the next page by itself, up to a limit.
  const lookFurther = useEffectEvent(() => loadMore(PAGE_SIZE));
  useEffect(() => {
    if (searching) {
      lookFurther();
    }
  }, [searching]);
  return { loadMore, rows, searching, status };
}

/** `everyones`: for who also reads what deleted colleagues left. */
export function useRecoveryList(kind: RecoveryKind, everyones: boolean): RecoveryList {
  const { loadMore, rows, searching, status } = useStuckPages(kind, everyones);
  const waiting =
    status === "LoadingFirstPage" || (rows.length === 0 && (searching || status === "LoadingMore"));
  return {
    canLookBack: status === "CanLoadMore",
    lookBack: () => loadMore(PAGE_SIZE),
    looking: status === "LoadingMore",
    rows: waiting ? undefined : rows,
  };
}

/**
 * How much of each kind is stuck, and the kind to open when the address names none: the first with
 * something in it. It stays that one while its rows are worked off. Null: nothing is stuck.
 */
export function useStuckKinds() {
  const [referenceNow] = useState(() => Date.now());
  const counts = useSignedInQuery(api.crm.recovery.counts, { referenceNow });
  const [first, setFirst] = useState<RecoveryKind | null>();
  if (counts && !first) {
    const found = counts.find(({ count }) => count > 0)?.kind ?? null;
    if (found !== first) {
      setFirst(found);
    }
  }
  return { counts, first };
}

/** Runs the one retry that the row's workflow has, and says what came of it. */
export function useRetry() {
  const toast = usePortalToast();
  const offline = useOffline();
  const sendEmail = useMutation(api.crm.emailRetry.retry);
  const retryPassportFile = useMutation(api.crm.recovery.retryPassportFile);
  const retryReminders = useMutation(api.crm.workflowNudges.retryNudgeRun);
  const startExport = useAction(api.crm.importActions.startPassengerExport);
  const [busyId, setBusyId] = useState<string | null>(null);

  const run = async (retry: RecoveryRetry) => {
    switch (retry.kind) {
      case "email": {
        const { queued } = await sendEmail({ eventId: retry.eventId });
        return queued > 0
          ? `Sending again to ${queued} ${queued === 1 ? "person" : "people"}`
          : "It was already sent again";
      }
      case "export": {
        const { kind: _kind, exportKind, ...command } = retry;
        await startExport({
          ...command,
          // SAFETY: the server stored this kind when the export was first started.
          exportKind: exportKind as Parameters<typeof startExport>[0]["exportKind"],
        });
        return "The export is running again";
      }
      case "passport_file":
        await retryPassportFile({ tempDocId: retry.tempDocId });
        return "The next clean-up tries it again";
      case "reminders":
        await retryReminders({ runKey: retry.runKey });
        return "The reminders are running again";
      default:
        return retry satisfies never;
    }
  };

  const press = async ({ id, retry }: RecoveryRow) => {
    if (!retry || busyId) {
      return;
    }
    if (offline) {
      toast.error(OFFLINE_MESSAGE);
      return;
    }
    setBusyId(id);
    try {
      toast.success(await run(retry));
    } catch (cause) {
      toast.error(errorWords(cause) || "That did not work. Try again in a moment.");
    }
    setBusyId(null);
  };
  return { busyId, press };
}
