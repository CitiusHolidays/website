import type { ModalCommandId } from "./modalCommandAdapter";
import type {
  COMMERCIAL_FILES_MODAL,
  READ_ONLY_MODALS,
  SpreadsheetModalId,
} from "./workspaceContract";

/** Every dialog the Staff Workspace can open. Each must state its lists in portalDataDependencies. */
export type PortalDialogId =
  | ModalCommandId
  | SpreadsheetModalId
  | (typeof READ_ONLY_MODALS)[number]
  | typeof COMMERCIAL_FILES_MODAL;
