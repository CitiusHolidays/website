"use client";

import { api } from "@convex/_generated/api";
import type { RecoveryKind } from "@convex/crm/recoveryKinds";
import { useAction, useConvexAuth, useMutation, usePaginatedQuery } from "convex/react";
import { useEffect, useState } from "react";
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

/** Both lists, of which one is asked. Once the sign-in has ended it asks nothing and keeps its rows. */
function useStuckWork(kind: RecoveryKind) {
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
  const [last, setLast] = useState({ emails, work });
  // The hook gives a new object on every draw; its rows and status stay the same until they change.
  const [now, before] = isEmail ? [emails, last.emails] : [work, last.work];
  if (isAuthenticated && (now.results !== before.results || now.status !== before.status)) {
    setLast({ emails, work });
  }
  return { ...(isAuthenticated ? { emails, work } : last), isEmail };
}

export function useRecoveryList(kind: RecoveryKind): RecoveryList {
  const { emails, isEmail, work } = useStuckWork(kind);
  const page = isEmail ? emails : work;
  const { loadMore, status } = page;
  const rows = isEmail
    ? emails.results.map(emailRow)
    : work.results.map((item) => stuckRow(kind, item));
  // Every page asked for shows as "LoadingMore" once, so counting those counts the pages.
  const [looked, setLooked] = useState({ rows: PAGE_SIZE, status });
  if (looked.status !== status) {
    setLooked({ rows: looked.rows + (status === "LoadingMore" ? PAGE_SIZE : 0), status });
  }
  const searching = rows.length === 0 && status === "CanLoadMore" && looked.rows < LOOK_BACK;
  useEffect(() => {
    if (searching) {
      loadMore(PAGE_SIZE);
    }
  }, [loadMore, searching]);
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
        return "The daily clean-up tries it again";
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
