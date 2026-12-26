"use client";

import { Loader2, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { useDialogPresence } from "@/components/portal/dialogPresence";
import {
  PortalDialogContents,
  PortalDialogOpenings,
} from "@/components/portal/PortalDialogPresence";
import {
  UnsavedChangesProvider,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import { ControlledDialog, ControlledDialogTitle } from "@/components/ui/application-dialog";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { PassportCheckFacts } from "./PassportCheckFields";
import { PassportCheckForm } from "./PassportCheckForm";
import { PassportCheckScanPane } from "./PassportCheckScanPane";
import { draftOf, hasNothingToCheck } from "./passportCheckPresentation";
import type { PassportCheckOpening, PassportCheckRun } from "./usePassportCheck";

const SECONDARY = "portal-small-btn min-h-11 border-brand-border text-brand-dark lg:min-h-9";
const PRIMARY =
  "portal-small-btn min-h-11 bg-citius-blue text-white hover:bg-citius-blue/90 lg:min-h-9";

function waitingWords(count: number) {
  return `${count} more ${count === 1 ? "passport" : "passports"} in this list ${count === 1 ? "waits" : "wait"} for a check.`;
}

/**
 * The end of one traveller: on to the next one, or out. The keyboard is put on the way on, so that
 * Enter opens the next passport.
 */
function CheckEnd({
  children,
  describedBy,
  moveTo = true,
  onClose,
  run,
}: {
  children?: ReactNode;
  describedBy?: string;
  /** False where the person still has something to read above. */
  moveTo?: boolean;
  onClose: () => void;
  run: PassportCheckRun;
}) {
  const { next, openNext, waitingCount } = run;
  const wayOnRef = useRef<HTMLButtonElement>(null);
  const moveRef = useRef(moveTo);
  useEffect(() => {
    if (moveRef.current) {
      wayOnRef.current?.focus();
    }
  }, []);
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-brand-border border-t bg-white px-4 py-3 sm:px-6">
      <p className="min-w-0 flex-1 basis-56 text-[length:var(--portal-meta-size)] text-brand-muted">
        {next
          ? `Next: ${next.fullName}. ${waitingWords(waitingCount)}`
          : "No one else loaded in this list waits for a check."}
      </p>
      {children}
      <Button
        aria-describedby={next ? undefined : describedBy}
        className={SECONDARY}
        onClick={onClose}
        ref={next ? undefined : wayOnRef}
        type="button"
      >
        Close
      </Button>
      {next ? (
        <Button
          aria-describedby={describedBy}
          className={PRIMARY}
          onClick={openNext}
          ref={wayOnRef}
          type="button"
        >
          Check next traveller
        </Button>
      ) : null}
    </div>
  );
}

function CheckMessage({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-6 text-center">
      <div className="max-w-md text-brand-dark text-sm" id={id}>
        {children}
      </div>
    </div>
  );
}

function Decided({
  onClose,
  opening: { decided, traveller },
  run,
}: {
  onClose: () => void;
  opening: PassportCheckOpening;
  run: PassportCheckRun;
}) {
  const id = useId();
  return (
    <>
      <CheckMessage id={id}>
        <p className="font-medium text-base">
          {traveller.fullName}
          {decided === "verified" ? " is marked verified." : " is marked as needing a correction."}
        </p>
      </CheckMessage>
      <CheckEnd describedBy={id} onClose={onClose} run={run} />
    </>
  );
}

function NotOpened({
  message,
  onClose,
  retry,
  run,
}: {
  message: string;
  onClose: () => void;
  retry: boolean;
  run: PassportCheckRun;
}) {
  const id = useId();
  return (
    <>
      <CheckMessage id={id}>
        <p role="alert">{message}</p>
      </CheckMessage>
      <CheckEnd describedBy={id} onClose={onClose} run={run}>
        {retry ? (
          <Button className={SECONDARY} onClick={() => run.openAgain()} type="button">
            Try again
          </Button>
        ) : null}
      </CheckEnd>
    </>
  );
}

function CheckBody({
  onClose,
  opening,
  run,
  savingRef,
}: {
  onClose: () => void;
  opening: PassportCheckOpening;
  run: PassportCheckRun;
  savingRef: { current: boolean };
}) {
  const { decided, details, earlier, error, scan } = opening;
  if (decided) {
    return <Decided onClose={onClose} opening={opening} run={run} />;
  }
  if (error) {
    return <NotOpened message={error} onClose={onClose} retry run={run} />;
  }
  if (!details) {
    return (
      <CheckMessage>
        <p className="flex items-center gap-2" role="status">
          <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
          Opening the passport…
        </p>
      </CheckMessage>
    );
  }
  if (hasNothingToCheck(details)) {
    return (
      <NotOpened
        message="This traveller has no passport scan or details to check yet."
        onClose={onClose}
        retry={false}
        run={run}
      />
    );
  }
  const scanPane = (
    <PassportCheckScanPane
      driveFileId={details.driveFileId}
      onFail={run.failScan}
      onRetry={run.retryScan}
      scan={scan}
    />
  );
  if (details.canDecide) {
    return (
      <PassportCheckForm
        details={details}
        earlier={earlier}
        onDecided={run.finish}
        onOpenAgain={run.openAgain}
        savingRef={savingRef}
        scanPane={scanPane}
      />
    );
  }
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:overflow-hidden">
        {scanPane}
        <div className="p-4 sm:p-6 lg:min-h-0 lg:overflow-y-auto">
          <PassportCheckFacts details={details} draft={draftOf(details.fields)} />
        </div>
      </div>
      <CheckEnd moveTo={false} onClose={onClose} run={run} />
    </>
  );
}

function PassportCheckWindow({ run }: { run: PassportCheckRun }) {
  const { close, opening } = run;
  const { gone, leaving } = useDialogPresence();
  const open = opening !== null && !leaving;
  const popupRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const savingRef = useRef(false);
  const { allowClose, report, requestClose } = useUnsavedChangesGuard({
    busy: () => savingRef.current,
    close,
    open,
    popupRef,
  });
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      close();
    }
  };
  return (
    <ControlledDialog
      allowClose={allowClose}
      backdropClassName="portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-slate-950/65"
      initialFocus={titleRef}
      onOpenChange={handleOpenChange}
      open={open}
      outsideDisabled
      popupClassName="portal-shell portal-dialog motion-reduce-spatial relative flex h-[calc(100dvh-1rem)] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-brand-border bg-white shadow-2xl sm:h-[calc(100dvh-2rem)]"
      popupRef={popupRef}
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.nestedModal} grid place-items-center p-2 sm:p-4`}
    >
      <PortalDialogContents onGone={gone} open={open}>
        {opening ? (
          <UnsavedChangesProvider report={report}>
            <div className="flex shrink-0 items-center justify-between gap-3 border-brand-border border-b px-4 py-3 sm:px-6">
              <ControlledDialogTitle
                className="min-w-0 font-heading font-semibold text-citius-blue text-lg focus:outline-none"
                ref={titleRef}
                tabIndex={-1}
              >
                Check passport: {opening.traveller.fullName}
              </ControlledDialogTitle>
              <Button
                aria-label="Close"
                className="grid size-11 shrink-0 place-items-center rounded-md text-brand-muted hover:bg-brand-light hover:text-brand-dark lg:size-9"
                onClick={requestClose}
                type="button"
              >
                <X aria-hidden="true" size={18} />
              </Button>
            </div>
            <CheckBody
              key={opening.id}
              onClose={requestClose}
              opening={opening}
              run={run}
              savingRef={savingRef}
            />
          </UnsavedChangesProvider>
        ) : null}
      </PortalDialogContents>
    </ControlledDialog>
  );
}

/** The passport check, open while a traveller's passport is. Going on to the next stays in one window. */
export function PassportCheckDialog({ run }: { run: PassportCheckRun }) {
  return (
    <PortalDialogOpenings openKey={run.opening ? "passport-check" : null}>
      <PassportCheckWindow run={run} />
    </PortalDialogOpenings>
  );
}
