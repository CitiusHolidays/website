"use client";

import type { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { type PostTourReportContent, postTourReportError } from "@convex/lib/postTourReportContent";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { guardPageLeave } from "@/lib/portal/pageLeave";
import { mapMutationError } from "@/lib/portal/runMutation";
import { colleaguesAnswers, isSaidAlready, mergeReports, type ReportDraft } from "./reportClash";

export type ReportWorkspace = NonNullable<
  FunctionReturnType<typeof api.crm.postTourReports.workspace>
>;
export type ReportView = NonNullable<ReportWorkspace["report"]>;
export type SaveReportDraft = (
  args: FunctionArgs<typeof api.crm.postTourReports.saveDraft>
) => Promise<FunctionReturnType<typeof api.crm.postTourReports.saveDraft>>;
export type SubmitReport = (
  args: FunctionArgs<typeof api.crm.postTourReports.submit>
) => Promise<FunctionReturnType<typeof api.crm.postTourReports.submit>>;

/** The report as it is stored now, for somebody who may prepare it. */
export type ReadReport = () => Promise<ReportWorkspace | null>;

interface KeptDraft extends ReportDraft {
  /** The stored report the draft is written over. Null: there was none. */
  reportId: Id<"postTourReports"> | null;
  revision: number;
}
// Unsaved drafts survive navigation within the tab, keyed by staff and Job Card.
const draftCache = new Map<string, KeptDraft>();

export const keptPostTourReportDraft = (viewerKey: string, jobCardId: string) =>
  draftCache.get(`${viewerKey}:${jobCardId}`);

export function forgetPostTourReportDraft(viewerKey: string, jobCardId: string) {
  draftCache.delete(`${viewerKey}:${jobCardId}`);
}

const nothing = () => undefined;
/** The draft stays for the next visit in this tab, so only closing or reloading the tab asks. */
const ASKS_FOR_THE_TAB = {
  ask: nothing,
  check: (to: URL | null) => (to ? "go" : "wait"),
  discard: nothing,
} as const;

function saveFailureMessage<Cause>(cause: Cause) {
  return mapMutationError(cause, "Report could not be saved. Your draft is still here.");
}

/** How the server begins its refusal when the report is not the one this person opened. */
const CHANGED = "Somebody else changed this report";
const TOLD = {
  archived:
    "Somebody archived this report while you had it open, so nothing of yours is saved yet. Press the button again to start a new report with what you wrote.",
  both: "Somebody else saved this report while you had it open, so nothing of yours is saved yet. What only they answered is in the form now. Where you both did, yours is in the form and theirs is listed at the end of the form. Press the button again to save it like this.",
  /** The save went through, and the press to submit did not. */
  notSubmitted:
    "Your answers are saved, and then somebody else saved this report, so it is not submitted yet. Their answers are in the form now. Read them, then press Submit report again.",
  theirs:
    "Somebody else saved this report while you had it open, so nothing of yours is saved yet. Their answers are in the form now, beside yours. Press the button again to save both.",
};

export function usePostTourReportDraft({
  onReadReport,
  onSaveDraft,
  onSubmitReport,
  report,
  viewerKey,
  workspace,
}: {
  onReadReport: ReadReport;
  onSaveDraft: SaveReportDraft;
  onSubmitReport: SubmitReport;
  report: ReportView | null;
  viewerKey: string;
  workspace: ReportWorkspace;
}) {
  const cacheKey = `${viewerKey}:${workspace.jobCardId}`;
  const [kept, setKept] = useState<KeptDraft>(() => {
    const stored = report?.content ?? workspace.initial;
    return (
      draftCache.get(cacheKey) ?? {
        before: stored,
        content: stored,
        reportId: report?.id ?? null,
        revision: report?.revision ?? 0,
        unsettled: [],
      }
    );
  });
  const { content: draft, reportId } = kept;
  const theirs = colleaguesAnswers(kept);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState(() => (theirs.length > 0 ? TOLD.both : ""));
  const [message, setMessage] = useState("");
  /** Typed, and not stored on the server yet. */
  const [unsaved, setUnsaved] = useState(() => draftCache.has(cacheKey));
  useEffect(() => (unsaved ? guardPageLeave(ASKS_FOR_THE_TAB) : undefined), [unsaved]);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const theirsRef = useRef<HTMLElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (error) {
      errorRef.current?.focus();
      // The message stays beside the buttons. What it speaks of stands at the end of a long form.
      theirsRef.current?.scrollIntoView?.({ block: "start" });
    }
  }, [error]);
  /** The draft as it is now, here and for the next visit in this tab. */
  const keep = (next: KeptDraft) => {
    const isStored = isSaidAlready(next);
    setKept(next);
    if (isStored) {
      draftCache.delete(cacheKey);
    } else {
      draftCache.set(cacheKey, next);
    }
    setUnsaved(!isStored);
  };
  const change = (content: PostTourReportContent) => {
    const next = { ...kept, content };
    setKept(next);
    draftCache.set(cacheKey, next);
    setUnsaved(true);
    setMessage("");
  };
  /** Takes in what a colleague saved meanwhile, so that the next press saves. Returns what to say. */
  const takeIn = async (mine: KeptDraft, isSaved: boolean) => {
    const now = await onReadReport();
    if (!now || now.report?.status === "submitted") {
      return null;
    }
    if (!now.report) {
      // A new report is written over nobody's answers, so everything in the form stays.
      const fresh = { before: now.initial, reportId: null, revision: 0, unsettled: [] };
      keep({ ...mine, ...fresh });
      return TOLD.archived;
    }
    const { content: stored, id, revision } = now.report;
    const next = { ...mergeReports(mine, stored), reportId: id, revision };
    keep(next);
    if (isSaved) {
      return TOLD.notSubmitted;
    }
    return colleaguesAnswers(next).length > 0 ? TOLD.both : TOLD.theirs;
  };
  const wordsFor = async <Cause>(cause: Cause, mine: KeptDraft, isSaved: boolean) => {
    const words = saveFailureMessage(cause);
    // Without the report of now, the server's own words stand: they say how to go on by hand.
    return words.startsWith(CHANGED)
      ? ((await takeIn(mine, isSaved).catch(() => null)) ?? words)
      : words;
  };
  const validationError = (submitting: boolean) => {
    if (formRef.current?.querySelector("[data-invalid-message]")) {
      return "Complete the tour dates in DD/MM/YYYY before saving.";
    }
    return postTourReportError(draft, submitting);
  };
  const send = async (submitting: boolean) => {
    let mine = kept;
    try {
      const saved = await onSaveDraft({
        content: draft,
        expectedRevision: kept.revision,
        jobCardId: workspace.jobCardId,
        reportId: reportId ?? undefined,
      });
      // Every word is stored by now, so none is left over when the report is submitted.
      mine = {
        before: draft,
        content: draft,
        reportId: saved.id,
        revision: saved.revision,
        unsettled: [],
      };
      keep(mine);
      if (submitting) {
        await onSubmitReport({ expectedRevision: saved.revision, reportId: saved.id });
      }
      setMessage(
        submitting ? "Report submitted." : "Draft saved. No submission alert has been sent."
      );
    } catch (cause) {
      setError(await wordsFor(cause, mine, mine !== kept));
    }
  };
  const save = async (submitting: boolean) => {
    if (busy.current) {
      return;
    }
    const validation = validationError(submitting);
    if (validation) {
      setError(validation);
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    setMessage("");
    await send(submitting).finally(() => {
      busy.current = false;
      setPending(false);
    });
  };
  return {
    change,
    draft,
    error,
    errorRef,
    formRef,
    message,
    pending,
    reportId,
    save,
    theirs,
    theirsRef,
  };
}
