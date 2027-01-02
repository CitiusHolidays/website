"use client";

import { useRef, useState } from "react";
import { MultiStateButton } from "@/components/motion-ui/multi-state-button";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input } from "@/components/portal/PortalModalForm";
import { PanelHead, PortalPanel } from "@/components/portal/PortalPanel";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import { ControlledDialogClose } from "@/components/ui/application-dialog";

export default function SaveViewDialog({ open, onClose, onSave, saving = false }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  const popupRef = useRef(null);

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
    <PortalPanel
      allowClose={allowClose}
      busy={saving}
      initialFocus={inputRef}
      onClose={closeAndReset}
      open={open}
      popupRef={popupRef}
      popupRender={<PortalForm aria-busy={saving || undefined} onSubmit={submit} saving={saving} />}
      triggerless={false}
    >
      <PortalDialogContents open={open}>
        <PanelHead title="Save current view" />
        <div className="min-h-0 flex-1 overflow-y-auto p-6 max-sm:px-4 max-sm:py-5">
          <p className="mb-5 text-pretty text-brand-muted text-sm">
            Keeps this page's search and filters under Pinned views.
          </p>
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
    </PortalPanel>
  );
}
