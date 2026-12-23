"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { Input } from "@/components/portal/PortalModalForm";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PlanDialog } from "../travellerApp/parts/day-plan/PlanDialog";
import { OFFLINE_MESSAGE, useOffline } from "../travellerApp/useOffline";
import type { GuideRow } from "./destinationWords";

const NAME_LIMIT = 120;

/** A new page needs only its name. The rest is written on the page itself. */
export function AddDestinationDialog({
  guides,
  onAdded,
  onClose,
  open,
}: {
  guides: readonly GuideRow[];
  onAdded: (id: string) => void;
  onClose: () => void;
  open: boolean;
}) {
  const saveDraft = useMutation(api.crm.destinationGuides.saveDraft);
  const offline = useOffline();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The name that is already there, once it was asked for. */
  const [taken, setTaken] = useState("");
  const saving = useRef(false);
  const nameField = useRef<HTMLInputElement>(null);
  const title = name.trim();
  const rename = (next: string) => {
    setName(next);
    setTaken("");
    setProblem(null);
  };
  const close = () => {
    rename("");
    onClose();
  };
  const { requestClose } = useUnsavedChangesGuard({
    busy: () => busy,
    close,
    open,
    unsaved: title !== "",
  });
  const add = async () => {
    if (saving.current) {
      return;
    }
    const same = guides.find(({ draft }) => draft.title.toLowerCase() === title.toLowerCase());
    if (same) {
      setTaken(same.draft.title);
      return;
    }
    if (offline) {
      setProblem(OFFLINE_MESSAGE);
      return;
    }
    saving.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const { id } = await saveDraft({
        content: { intro: "", matches: [], sections: [], title },
        expectedRevision: 0,
      });
      close();
      onAdded(id);
    } catch (cause) {
      setProblem(mapMutationError(cause, "The page could not be added. Try again."));
    }
    saving.current = false;
    setBusy(false);
  };
  return (
    <PlanDialog
      busy={busy}
      closeLabel="Cancel"
      error={problem}
      help="Name the place. You write the rest on the page that opens, and travellers see nothing until it is published."
      initialFocus={nameField}
      onClose={requestClose}
      onSubmit={add}
      open={open}
      submitLabel="Add and open"
      title="Add a destination"
    >
      <Input
        error={taken ? `${taken} is already here. Open it from the list.` : ""}
        fieldKey="name"
        label="Name of the place"
        maxLength={NAME_LIMIT}
        onChange={rename}
        placeholder="Kashmir"
        ref={nameField}
        required
        value={name}
      />
    </PlanDialog>
  );
}
