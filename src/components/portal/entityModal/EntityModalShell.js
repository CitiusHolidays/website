"use client";

import { X } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { MultiStateButton } from "@/components/motion-ui/multi-state-button";
import { useDialogPresence } from "@/components/portal/dialogPresence";
import { usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { PortalForm } from "@/components/portal/PortalForm";
import { LifecycleDates } from "@/components/portal/PortalModalForm";
import {
  UnsavedChangesProvider,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import {
  ControlledDialog,
  ControlledDialogClose,
  ControlledDialogTitle,
} from "@/components/ui/application-dialog";
import {
  getEntityModalFieldColumns,
  getEntityModalMaxWidthClass,
} from "@/lib/portal/entityModalLayout";
import { portalMotionTransition } from "@/lib/portal/portalMotion";
import { READ_ONLY_MODALS } from "@/lib/portal/workspaceContract";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { EntityModalFieldsPrimary } from "./EntityModalFieldsPrimary";
import { EntityModalFieldsSecondary } from "./EntityModalFieldsSecondary";
import { getEntityModalSectionMeta } from "./entityModalSectionMeta";

/** The button that sends the form, in the words of what it does. */
const SAVE_LABELS = { idle: "Save", saved: "Saved", saving: "Saving…" };
const MODAL_SAVE_LABELS = {
  expenseReject: { idle: "Reject", saved: "Rejected", saving: "Rejecting…" },
  query: { idle: "Save query", saved: "Query saved", saving: "Saving query…" },
};

function resolveSaveButtonState({ error, isSaving }) {
  if (error) {
    return "error";
  }
  return isSaving ? "saving" : "idle";
}

function renderFieldContent({ fieldBody, fieldColumns, isDetailLoading, isDetailMissing }) {
  if (isDetailLoading) {
    return (
      <div aria-live="polite" className="py-8 text-center text-brand-muted text-sm" role="status">
        Loading the current record…
      </div>
    );
  }
  if (isDetailMissing) {
    return (
      <p className="portal-form-alert" role="alert">
        This record is no longer available or you do not have access.
      </p>
    );
  }
  return (
    <div className={fieldColumns === 1 ? "grid grid-cols-1 gap-4" : "grid gap-4 md:grid-cols-2"}>
      {fieldBody}
    </div>
  );
}

function entityModalPopupClassName(modal) {
  return `portal-shell portal-dialog motion-reduce-spatial pointer-events-auto relative flex max-h-[90vh] w-full ${getEntityModalMaxWidthClass(modal)} flex-col overflow-hidden overscroll-contain rounded-xl border border-brand-border bg-white shadow-portal max-sm:fixed max-sm:inset-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:max-w-none max-sm:rounded-none max-sm:border-0`;
}

/** Moves focus to the modal error, or else to the first invalid field, after each change. */
function useEntityModalFocusTargets(error, fieldErrorSignature) {
  const formRef = useRef(null);
  const errorRef = useRef(null);

  useEffect(() => {
    if (!error) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      errorRef.current?.focus({ preventScroll: true });
      errorRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [error]);

  useEffect(() => {
    if (fieldErrorSignature === "{}") {
      return;
    }

    const frame = requestAnimationFrame(() => {
      const invalidField = formRef.current?.querySelector(
        '[aria-invalid="true"]:not([aria-hidden="true"]):not([type="hidden"])'
      );
      invalidField?.focus({ preventScroll: true });
      invalidField?.scrollIntoView?.({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [fieldErrorSignature]);

  return { errorRef, formRef };
}

/** `subject` names the record behind the window, for a form that shows none of its fields. */
function EntityModalHeader({ description, savePending, subject, title }) {
  return (
    <div className="flex shrink-0 items-start justify-between gap-4 border-brand-border border-b bg-white py-4 pr-3 pl-6 max-sm:pr-2 max-sm:pl-4">
      <div className="min-w-0 pt-1">
        <ControlledDialogTitle className="text-pretty font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight">
          {title}
        </ControlledDialogTitle>
        {subject ? (
          <p className="mt-1 break-words text-brand-dark text-sm" id="portal-entity-modal-subject">
            {subject}
          </p>
        ) : null}
        {description ? (
          <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
            {description}
          </p>
        ) : null}
      </div>
      <ControlledDialogClose
        render={
          <Button
            aria-label="Close dialog"
            className="portal-record-icon-btn"
            disabled={savePending}
            type="button"
          />
        }
      >
        <X aria-hidden="true" size={18} />
      </ControlledDialogClose>
    </div>
  );
}

function EntityModalErrorAlert({ error, errorRef, shouldReduceMotion }) {
  const errorTransition = portalMotionTransition(shouldReduceMotion, 0.16);
  const hiddenTransform = shouldReduceMotion ? "translateY(0)" : "translateY(-4px)";
  return (
    <AnimatePresence>
      {error ? (
        <m.div
          animate={{ opacity: 1, transform: "translateY(0)" }}
          aria-live="assertive"
          className="portal-form-alert mb-5 outline-none"
          exit={{ opacity: 0, transform: hiddenTransform }}
          id="portal-entity-modal-error"
          initial={{ opacity: 0, transform: hiddenTransform }}
          key="entity-modal-error"
          ref={errorRef}
          role="alert"
          tabIndex={-1}
          transition={errorTransition}
        >
          {error}
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}

function EntityModalLifecycle({ lifecycleJobCard, lifecycleProposal, lifecycleQuery, modal }) {
  return (
    <>
      {(modal === "query" || modal === "queryStatus") && lifecycleQuery && (
        <LifecycleDates
          items={[
            { label: "Created", value: lifecycleQuery.createdAt },
            {
              label: "Submitted to Contracting",
              value: lifecycleQuery.submittedToContractingAt,
            },
            { label: "Confirmed", value: lifecycleQuery.confirmedAt },
          ]}
        />
      )}
      {modal === "proposal" && lifecycleProposal && (
        <LifecycleDates
          items={[
            { label: "Created", value: lifecycleProposal.createdAt },
            { label: "Sales handoff", value: lifecycleProposal.sentToSalesAt },
            { label: "Client delivery", value: lifecycleProposal.sentToClientAt },
            { label: "Proposal Doc", value: lifecycleProposal.finalizedPdf?.uploadedAt },
          ]}
        />
      )}
      {modal === "jobCard" && lifecycleJobCard && (
        <LifecycleDates
          items={[
            { label: "Opened", value: lifecycleJobCard.createdAt },
            { label: "Last updated", value: lifecycleJobCard.updatedAt },
          ]}
        />
      )}
    </>
  );
}

function EntityModalFooter({ detailBlocked, modal, saveButtonState, savePending }) {
  const isReadOnlyModal = READ_ONLY_MODALS.includes(modal);
  const labels = MODAL_SAVE_LABELS[modal] ?? SAVE_LABELS;
  return (
    <div
      className={`flex shrink-0 justify-end gap-2 border-brand-border border-t bg-white px-6 py-3 max-sm:grid max-sm:px-4 max-sm:pb-[max(0.75rem,var(--safe-area-inset-bottom))] ${isReadOnlyModal ? "" : "max-sm:grid-cols-2"}`}
    >
      <ControlledDialogClose
        render={
          <Button
            className="portal-outline-btn max-sm:w-full"
            data-testid="portal-entity-modal-cancel"
            disabled={savePending}
            type="button"
          />
        }
      >
        {isReadOnlyModal ? "Close" : "Cancel"}
      </ControlledDialogClose>
      {!isReadOnlyModal && (
        <MultiStateButton
          className="portal-primary-btn disabled:opacity-60 max-sm:w-full"
          data-testid="portal-entity-modal-save"
          disabled={savePending || detailBlocked}
          idleIcon={false}
          savedLabel={labels.saved}
          savingLabel={labels.saving}
          state={saveButtonState}
          type="submit"
        >
          {labels.idle}
        </MultiStateButton>
      )}
    </div>
  );
}

export function EntityModalShell({
  modal,
  submit,
  close,
  detailState,
  error,
  fieldErrors = {},
  fieldProblems,
  isSaving,
  subject,
  title,
  lifecycleQuery,
  lifecycleProposal,
  lifecycleJobCard,
  primaryProps,
  secondaryProps,
  unsaved = false,
}) {
  const shouldReduceMotion = useReducedMotion();
  const confirmActive = usePortalConfirmActive();
  const { errorRef, formRef } = useEntityModalFocusTargets(error, JSON.stringify(fieldErrors));

  const { gone, leaving } = useDialogPresence();
  const open = Boolean(modal) && !leaving;
  const { allowClose, report } = useUnsavedChangesGuard({
    close,
    open,
    popupRef: formRef,
    unsaved,
  });

  const saveButtonState = resolveSaveButtonState({ error, isSaving });

  const handleOpenChange = (nextOpen) => {
    if (!(nextOpen || isSaving)) {
      close();
    }
  };
  const handleSubmit = (event) => {
    if (isSaving || !open) {
      event.preventDefault();
      return;
    }
    submit(event);
  };
  const resolveInitialFocus = () => {
    const popup = formRef.current;
    return (
      popup?.querySelector(
        "[data-entity-modal-autofocus], input:not([type='hidden'], [readonly], :disabled), button[role='combobox']:not(:disabled), textarea:not([readonly], :disabled)"
      ) || popup
    );
  };
  const describedBy =
    [error && "portal-entity-modal-error", subject && "portal-entity-modal-subject"]
      .filter(Boolean)
      .join(" ") || undefined;
  const isDetailLoading = detailState === "loading";
  const isDetailMissing = detailState === "missing";

  const fieldBody = (
    <>
      <EntityModalFieldsPrimary {...primaryProps} disabled={isSaving} />
      <EntityModalFieldsSecondary {...secondaryProps} disabled={isSaving} />
    </>
  );

  return (
    <ControlledDialog
      allowClose={allowClose}
      backdropClassName="portal-entity-modal-backdrop portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      closeDisabled={open && (confirmActive || isSaving)}
      initialFocus={resolveInitialFocus}
      modal={!confirmActive}
      onOpenChange={handleOpenChange}
      open={open}
      popupClassName={entityModalPopupClassName(modal)}
      popupRef={formRef}
      popupRender={
        <PortalForm
          aria-busy={isSaving || undefined}
          aria-describedby={describedBy}
          data-testid="portal-entity-modal"
          onSubmit={handleSubmit}
          problems={fieldProblems}
          tabIndex={-1}
        />
      }
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.entityModal} grid place-items-center p-4 sm:p-6`}
    >
      <PortalDialogContents onGone={gone} open={open}>
        {modal ? (
          <UnsavedChangesProvider report={report}>
            <EntityModalHeader
              description={getEntityModalSectionMeta(modal)?.description}
              savePending={isSaving}
              subject={subject}
              title={title}
            />
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 [scrollbar-gutter:stable] max-sm:px-4 max-sm:py-5">
              <EntityModalErrorAlert
                error={error}
                errorRef={errorRef}
                shouldReduceMotion={shouldReduceMotion}
              />
              <EntityModalLifecycle
                lifecycleJobCard={lifecycleJobCard}
                lifecycleProposal={lifecycleProposal}
                lifecycleQuery={lifecycleQuery}
                modal={modal}
              />
              <fieldset className="min-w-0" disabled={isSaving}>
                {renderFieldContent({
                  fieldBody,
                  fieldColumns: getEntityModalFieldColumns(modal),
                  isDetailLoading,
                  isDetailMissing,
                })}
              </fieldset>
            </div>
            <EntityModalFooter
              detailBlocked={isDetailLoading || isDetailMissing}
              modal={modal}
              saveButtonState={saveButtonState}
              savePending={isSaving}
            />
          </UnsavedChangesProvider>
        ) : null}
      </PortalDialogContents>
    </ControlledDialog>
  );
}
