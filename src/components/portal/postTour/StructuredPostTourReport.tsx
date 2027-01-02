"use client";

import { api } from "@convex/_generated/api";
import { useConvex, useMutation } from "convex/react";
import { type RefObject, useId, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { PortalForm } from "@/components/portal/PortalForm";
import { useReportRecordBusy } from "@/components/portal/record/recordDrawerContext";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import {
  AssessmentSection,
  ClosureSection,
  HitMissSection,
  PerformanceSection,
  SupplierSection,
  TourDetailsSection,
} from "./PostTourReportSections";
import { Answers, ReportDocument } from "./ReportDocument";
import { ReportLayout } from "./ReportLayout";
import { leftOutOf } from "./reportClash";
import { reportFieldProblems } from "./reportQuestions";
import {
  forgetPostTourReportDraft,
  keptPostTourReportDraft,
  type ReadReport,
  type ReportView,
  type ReportWorkspace,
  type SaveReportDraft,
  type SubmitReport,
  usePostTourReportDraft,
} from "./usePostTourReportDraft";

/** Tabbing to a field scrolls it clear of the save bar, with its label and help still in view. */
const CLEAR_OF_SAVE_BAR = "[&_:is(.portal-field,.portal-form-option)]:scroll-mb-32!";

/**
 * Stays at the foot of the drawer while the report is long, over the room RecordBody leaves there. What
 * came of the last save shows here, beside the buttons that caused it.
 */
function SaveBar({
  error,
  errorRef,
  id,
  message,
  onSaveDraft,
  pending,
}: {
  error: string;
  errorRef: RefObject<HTMLParagraphElement | null>;
  id: string;
  message: string;
  onSaveDraft: () => void;
  pending: boolean;
}) {
  return (
    <div className="sticky -bottom-[max(2.5rem,var(--safe-area-inset-bottom))] z-10 grid gap-3 border-brand-border border-t bg-white pt-3 pb-[max(0.75rem,var(--safe-area-inset-bottom))]">
      {error ? (
        <p
          className="portal-form-alert outline-none"
          id={`${id}-error`}
          ref={errorRef}
          role="alert"
          tabIndex={-1}
        >
          {error} What you typed stays here until you close or reload this page.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {message ? (
          <p className="min-w-0 text-portal-success text-sm sm:me-auto" role="status">
            {message}
          </p>
        ) : null}
        <Button disabled={pending} onClick={onSaveDraft} type="button" variant="outline">
          {pending ? "Saving..." : "Save draft"}
        </Button>
        <Button disabled={pending} type="submit" variant="primary">
          Submit report
        </Button>
      </div>
    </div>
  );
}

export function PostTourReportForm({
  workspace,
  report,
  viewerKey,
  onReadReport,
  onSaveDraft,
  onSubmitReport,
}: {
  workspace: ReportWorkspace;
  report: ReportView | null;
  viewerKey: string;
  onReadReport: ReadReport;
  onSaveDraft: SaveReportDraft;
  onSubmitReport: SubmitReport;
}) {
  const {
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
  } = usePostTourReportDraft({
    onReadReport,
    onSaveDraft,
    onSubmitReport,
    report,
    viewerKey,
    workspace,
  });
  useReportRecordBusy(pending);
  const id = useId();
  const submitForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    return save(true);
  };
  const saveDraft = () => save(false);
  const section = { change, draft };
  return (
    <PortalForm
      aria-label="Internal post-tour report"
      className={CLEAR_OF_SAVE_BAR}
      data-report-id={reportId ?? "new"}
      onSubmit={submitForm}
      problems={() => reportFieldProblems(draft)}
      ref={formRef}
      saving="heldInside"
    >
      <SavingFields className="min-w-0" saving={pending}>
        <TourDetailsSection {...section} idPrefix={id} />
        <PerformanceSection {...section} />
        <HitMissSection {...section} />
        <SupplierSection {...section} />
        <ClosureSection {...section} />
        <AssessmentSection {...section} report={report} viewerName={workspace.viewerName} />
      </SavingFields>
      <p className="mb-4 max-w-prose text-[length:var(--portal-meta-size)] text-brand-muted leading-5">
        Submit shares the report with CRM staff and alerts only the selected Directors, Finance Head
        and related Sales/Contracting people. Drafts send no alert.
      </p>
      {theirs.length > 0 ? (
        <section
          aria-label="What your colleague answered"
          className="mb-4 scroll-mt-20"
          ref={theirsRef}
        >
          <h3 className="mb-3 font-semibold text-brand-dark text-sm">
            What your colleague answered where you did too
          </h3>
          <Answers answers={theirs.map((answer) => ({ ...answer, wide: true }))} />
        </section>
      ) : null}
      <SaveBar
        error={error}
        errorRef={errorRef}
        id={id}
        message={message}
        onSaveDraft={saveDraft}
        pending={pending}
      />
    </PortalForm>
  );
}

/** A colleague submitted the report while this person wrote: their words are not in it, and stay here. */
function LeftOut({ report, workspace }: { report: ReportView; workspace: ReportWorkspace }) {
  const { jobCardId, viewerKey } = workspace;
  const [draft, setDraft] = useState(() => keptPostTourReportDraft(viewerKey, jobCardId));
  const answers = draft ? leftOutOf(report.content, draft) : [];
  if (answers.length === 0) {
    return null;
  }
  return (
    <section aria-label="What you wrote" className="mb-6 border-brand-border border-b pb-6">
      <p className="portal-form-alert" role="alert">
        Somebody else submitted this report while you were writing. These answers of yours are not
        in it. Copy what is still needed and give it to them. It stays here until you close or
        reload this page.
      </p>
      <div className="my-4">
        <Answers answers={answers.map((answer) => ({ ...answer, wide: true }))} />
      </div>
      <Button
        onClick={() => {
          forgetPostTourReportDraft(viewerKey, jobCardId);
          setDraft(undefined);
        }}
        type="button"
        variant="outline"
      >
        Take this away
      </Button>
    </section>
  );
}

/** The report to fill in, the stored one to read, or who can write it. */
function ReportBody({
  onReadReport,
  onSaveDraft,
  onSubmitReport,
  workspace,
}: {
  onReadReport: ReadReport;
  onSaveDraft: SaveReportDraft;
  onSubmitReport: SubmitReport;
  workspace: ReportWorkspace;
}) {
  const { canPrepare, report } = workspace;
  if (!(report || canPrepare)) {
    return (
      <p className="max-w-prose text-brand-muted text-sm">
        No submitted report yet. Only the assigned Tour Manager, assigned Operations owner or
        Operations Head can prepare it.
      </p>
    );
  }
  return (
    <ReportLayout>
      {report && (!canPrepare || report.status === "submitted") ? (
        <>
          {report.status === "submitted" ? <LeftOut report={report} workspace={workspace} /> : null}
          <ReportDocument
            content={report.content}
            report={report}
            viewerName={workspace.viewerName}
          />
        </>
      ) : (
        <PostTourReportForm
          onReadReport={onReadReport}
          onSaveDraft={onSaveDraft}
          onSubmitReport={onSubmitReport}
          report={report}
          viewerKey={workspace.viewerKey}
          workspace={workspace}
        />
      )}
    </ReportLayout>
  );
}

export function StructuredPostTourReport({
  workspace,
}: {
  workspace: ReportWorkspace | null | undefined;
}) {
  const convex = useConvex();
  const archive = useMutation(api.crm.postTourReports.archive);
  const saveDraft = useMutation(api.crm.postTourReports.saveDraft);
  const submitReport = useMutation(api.crm.postTourReports.submit);
  const { confirm } = usePortalConfirm();
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState("");
  const archiveReport = async (item: ReportView, restore = false) => {
    setError("");
    try {
      await confirm({
        confirmLabel: restore ? "Restore report" : "Archive report",
        danger: !restore,
        message: restore
          ? "Restore this report to its previous state. This sends no new submission alert."
          : "Staff no longer see this report, and alerts about it that are still waiting are not sent. Nothing is deleted: an Admin can restore it.",
        onConfirm: async () => {
          await archive({ expectedRevision: item.revision, reportId: item.id, restore });
          if (workspace) {
            forgetPostTourReportDraft(workspace.viewerKey, workspace.jobCardId);
          }
          setEpoch((value) => value + 1);
        },
        title: restore ? "Restore internal report?" : "Archive internal report?",
      });
    } catch {
      setError("The report could not be archived or restored. It has not been removed.");
    }
  };
  if (workspace === undefined) {
    return (
      <p className="text-brand-muted text-sm" role="status">
        Loading the internal report...
      </p>
    );
  }
  if (workspace === null) {
    return (
      <p className="text-brand-muted text-sm" role="status">
        Select an available Job Card to read or prepare its internal report.
      </p>
    );
  }
  const { report } = workspace;
  const submitted = report?.status === "submitted";
  return (
    <section aria-label="Post-Tour Feedback & Learning Form">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-prose">
          <h3 className="font-heading font-semibold text-base text-brand-dark">
            Post-Tour Feedback & Learning Form
          </h3>
          <p className="mt-1 text-brand-muted text-sm">
            {submitted
              ? "Submitted. All CRM staff can read it."
              : "Save a private draft or submit the completed report. This is separate from traveller feedback."}
          </p>
          <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
            Internal use only.
            {submitted
              ? ""
              : " For Operations, Tour Managers and Management. About 5–7 minutes on a phone."}
          </p>
        </div>
        {report?.canArchive ? (
          <Button onClick={() => archiveReport(report)} type="button" variant="outline">
            Archive report
          </Button>
        ) : null}
      </header>
      {error ? (
        <p className="portal-form-alert mb-6" role="alert">
          {error}
        </p>
      ) : null}
      <ReportBody
        key={`${workspace.viewerKey}:${workspace.jobCardId}:${submitted ? "submitted" : "editing"}:${epoch}`}
        onReadReport={() =>
          convex.query(api.crm.postTourReports.workspace, { jobCardId: workspace.jobCardId })
        }
        onSaveDraft={saveDraft}
        onSubmitReport={submitReport}
        workspace={workspace}
      />
      {workspace.archived.length ? (
        <details className="mt-8 border-brand-border border-t pt-3">
          <summary className="min-h-11 cursor-pointer content-center font-medium text-brand-dark text-sm">
            Archived reports, Admin only
          </summary>
          <ul className="divide-y divide-brand-border">
            {workspace.archived.map((item) => (
              <li className="py-3" key={item.id}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-brand-dark text-sm">
                    {item.preparedBy} · {item.content.tour.client}
                  </span>
                  <Button onClick={() => archiveReport(item, true)} type="button" variant="small">
                    Restore report
                  </Button>
                </div>
                <details>
                  <summary className="min-h-11 cursor-pointer content-center text-citius-blue text-sm">
                    Read archived report
                  </summary>
                  <div className="max-w-3xl pt-3">
                    <ReportDocument
                      content={item.content}
                      report={item}
                      viewerName={workspace.viewerName}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
