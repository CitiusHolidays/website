import { closeRecordLink } from "@/lib/portal/recordLink";
import type { DeleteArgs } from "@/lib/portal/workspaceContract";
import type { MutationLike } from "../workspace/workspaceStateTypes";
import type { RecordAction } from "./RecordDocument";
import type { RecordWorkspace } from "./recordTypes";

/** Delete with the list's own question and command. The drawer closes once the record is gone. */
export function deleteRecordAction<Args extends DeleteArgs>({
  args,
  confirmMessage,
  deleteItem,
  label,
  name,
  remove,
}: {
  args: Args;
  /** Replaces the plain question when more than the listed record goes. */
  confirmMessage?: string;
  deleteItem: RecordWorkspace["deleteItem"];
  label: string;
  /** What the question calls the record. */
  name: string;
  remove: MutationLike<Args>;
}): RecordAction {
  return {
    danger: true,
    id: "delete",
    label,
    onSelect: () =>
      deleteItem(
        name,
        async (removeArgs: Args) => {
          const result = await remove(removeArgs);
          closeRecordLink();
          return result;
        },
        args,
        confirmMessage ? { confirmMessage } : undefined
      ),
  };
}

/** Edit as the main button and Delete in the menu, or neither, as the row has them. */
export function editAndDelete<Args extends DeleteArgs>(
  allowed: boolean,
  {
    canDelete = true,
    edit,
    noun,
    ...remove
  }: Omit<Parameters<typeof deleteRecordAction<Args>>[0], "label"> & {
    /** The server's answer for this record, where its row carries one. */
    canDelete?: boolean;
    edit: () => void;
    noun: string;
  }
): { main: RecordAction | null; menu: RecordAction[] } {
  return allowed
    ? {
        main: { id: "edit", label: `Edit ${noun}`, onSelect: edit },
        menu: canDelete ? [deleteRecordAction({ ...remove, label: `Delete ${noun}` })] : [],
      }
    : { main: null, menu: [] };
}
