import { isPortalValidationError, validateModalForm } from "@/lib/portal/formValidation";
import {
  createProductionModalCommandAdapter,
  type ModalCommandForm,
} from "@/lib/portal/modalCommandAdapter";
import { executeModalCommand } from "@/lib/portal/modalCommandExecutor";
import { JOB_CARD_MODALS } from "@/lib/portal/modalLifecycle";
import {
  ChangedMeanwhileError,
  type CommandValues,
  UnfinishedSaveError,
} from "@/lib/portal/recordChanges";
import { mapMutationError, runMutation } from "@/lib/portal/runMutation";
import type { RecordWorkspace } from "./recordTypes";

/** Field values as the forms hold them: text, with dates as YYYY-MM-DD. */
export type RecordValues = Record<string, string>;

type RecordSaveResult =
  | { ok: true }
  | {
      error?: string;
      fieldErrors?: Record<string, string>;
      /** What fields that someone else changed hold now: editing goes on from these. */
      now?: RecordValues;
      ok: false;
      /** The same as the server holds them, for the next save to name. */
      told?: CommandValues;
    };

/**
 * Gets only the fields that changed, and what the open fields held when editing began. `told` is what a
 * refusal before this said that the record holds: a field the form works out from others is in it too.
 */
export type RecordSave = (
  patch: RecordValues,
  opened: RecordValues,
  told?: CommandValues
) => Promise<RecordSaveResult>;

/**
 * What each form's command calls when a saved record is changed in place. The commands are
 * JavaScript and take any object, so the compiler checks a caller against this list.
 */
interface RecordCommands {
  query: { commercial: Pick<RecordWorkspace, "updateQuery"> };
}

interface SaveRecordInput<Modal extends keyof RecordCommands> {
  commands: RecordCommands[Modal];
  /** The record's whole form, as its edit form would open it. */
  form: ModalCommandForm;
  /** The form this record is edited in, for example "query". */
  modal: Modal;
  opened: RecordValues;
  patch: RecordValues;
  told?: CommandValues;
  workspace: Pick<RecordWorkspace, "access" | "has" | "toast">;
}

/** Saves a change made in place through the same validation and command as the record's form. */
export async function saveRecord<Modal extends keyof RecordCommands>({
  commands,
  form,
  modal,
  opened,
  patch,
  told = {},
  workspace,
}: SaveRecordInput<Modal>): Promise<RecordSaveResult> {
  const { access, has, toast } = workspace;
  const policy = { access: access ?? undefined, has, jobCardModals: JOB_CARD_MODALS };
  const nextForm = { ...form, ...opened, ...patch, _opened: opened, _saved: told };
  try {
    validateModalForm(modal, nextForm, policy);
  } catch (error) {
    if (isPortalValidationError(error) && error.field) {
      return { fieldErrors: error.fields, ok: false };
    }
    return { error: mapMutationError(error, "Unable to save."), ok: false };
  }
  try {
    // The section shows its own error, so only success is announced as a toast.
    const showToast = { error: () => undefined, success: toast.success };
    await runMutation({ label: "Save", showToast, successMessage: "Saved" }, () =>
      executeModalCommand({
        adapter: createProductionModalCommandAdapter({
          administration: {},
          commercial: commands.commercial,
          operations: {},
          policy,
        }),
        form: nextForm,
        modal,
      })
    );
    return { ok: true };
  } catch (error) {
    const unfinished = error instanceof UnfinishedSaveError ? error : null;
    const now = unfinished?.now ?? {};
    const cause = unfinished?.cause;
    return {
      error: mapMutationError(error, "Unable to save."),
      now: Object.fromEntries(Object.entries(now).map(([name, value]) => [name, String(value)])),
      ok: false,
      told: cause instanceof ChangedMeanwhileError ? { ...told, ...cause.now } : told,
    };
  }
}
