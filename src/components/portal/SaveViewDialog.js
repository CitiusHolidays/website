"use client";

import { X } from "lucide-react";
import { useRef, useState } from "react";
import { MultiStateButton } from "@/components/motion-ui/multi-state-button";
import { usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input } from "@/components/portal/PortalModalForm";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import {
  ControlledDialog,
  ControlledDialogClose,
  ControlledDialogTitle,
} from "@/components/ui/application-dialog";
import { PORTAL_Z } from "@/lib/portal/zIndex";

export default function SaveViewDialog({ open, onClose, onSave, saving = false }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  const popupRef = useRef(null);
  const confirmActive = usePortalConfirmActive();

  const closeAndReset = () => {
    setName("");
    setError("");
    onClose();
  };
  const { allowClose } = useUnsavedChangesGuard({
    busy: () => saving,
    close: closeAndReset,
    open,
    popupRef,
    unsaved: Boolean(name.trim()),
  });
  const handleNameChange = (value) => {
    setError("");
    setName(value);
  };
  const handleOpenChange = (nextOpen) => {
    if (!nextOpen) {
      closeAndReset();
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) {
      return;
    }
    setError("");
    try {
      await onSave(trimmed, { isFavorite: true });
      closeAndReset();
    } catch {
      setError("This view was not saved. Try again.");
    }
  };

  return (
    <ControlledDialog
      allowClose={allowClose}
      backdropClassName="portal-entity-modal-backdrop portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      closeDisabled={confirmActive || saving}
      initialFocus={inputRef}
      modal={!confirmActive}
      onOpenChange={handleOpenChange}
      open={open}
      popupClassName="portal-shell portal-dialog motion-reduce-spatial pointer-events-auto relative flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden overscroll-contain rounded-xl border border-brand-border bg-white shadow-portal max-sm:fixed max-sm:inset-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:max-w-none max-sm:rounded-none max-sm:border-0"
      popupRef={popupRef}
      popupRender={<PortalForm aria-busy={saving || undefined} onSubmit={submit} />}
      viewportClassName={`fixed inset-0 ${PORTAL_Z.entityModal} grid place-items-center p-4 sm:p-6`}
    >
      <PortalDialogContents open={open}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-brand-border border-b py-4 pr-3 pl-6 max-sm:pr-2 max-sm:pl-4">
          <div className="min-w-0 pt-1">
            <ControlledDialogTitle className="font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight">
              Save current view
            </ControlledDialogTitle>
            <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
              Keeps this page's search and filters under Pinned views.
            </p>
          </div>
          <ControlledDialogClose
            render={
              <Button
                aria-label="Close dialog"
                className="portal-record-icon-btn"
                disabled={saving}
                type="button"
              />
            }
          >
            <X aria-hidden="true" size={18} />
          </ControlledDialogClose>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-6 max-sm:px-4 max-sm:py-5">
          <Input
            error={error}
            label="View name"
            maxLength={80}
            onChange={handleNameChange}
            placeholder="e.g. My open queries"
            ref={inputRef}
            value={name}
          />
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-brand-border border-t bg-white px-6 py-3 max-sm:grid max-sm:grid-cols-2 max-sm:px-4 max-sm:pb-[max(0.75rem,var(--safe-area-inset-bottom))]">
          <ControlledDialogClose
            render={<Button className="portal-outline-btn" disabled={saving} type="button" />}
          >
            Cancel
          </ControlledDialogClose>
          <MultiStateButton
            className="portal-primary-btn disabled:opacity-60"
            disabled={!name.trim()}
            idleIcon={false}
            savingLabel="Saving…"
            state={saving ? "saving" : "idle"}
            type="submit"
          >
            Save
          </MultiStateButton>
        </div>
      </PortalDialogContents>
    </ControlledDialog>
  );
}
