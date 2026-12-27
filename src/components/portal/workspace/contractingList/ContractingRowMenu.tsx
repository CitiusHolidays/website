"use client";

import { CircleCheck, FolderOpen, UsersRound } from "lucide-react";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { assignTeamsForm } from "@/lib/portal/assignTeamsForm";
import { buildContractingSurfaceStatusAction } from "@/lib/portal/contractingQueryActions";
import { canDeleteQuery } from "@/lib/portal/queryDeletionAccess";
import type { ContractingViewProps, PortalQueryListRow } from "../portalViewTypes";
import { DeleteButton } from "../portalWorkspaceListUi";

type ContractingActionKind = "assign" | "files" | "status";

const ACTION_ICON = {
  assign: UsersRound,
  files: FolderOpen,
  status: CircleCheck,
} satisfies Record<ContractingActionKind, typeof FolderOpen>;

/** A query without a Contracting SPOC needs one first; after that the status is what moves. */
export function ContractingRowMenu({
  access,
  canAssign,
  deleteItem,
  has,
  openModal,
  removeQuery,
  row,
}: Pick<
  ContractingViewProps,
  "access" | "canAssign" | "deleteItem" | "has" | "openModal" | "removeQuery"
> & { row: PortalQueryListRow }) {
  const queryId = String(row.id);
  const statusAction = buildContractingSurfaceStatusAction(row, has);
  let primaryKind: ContractingActionKind = statusAction ? "status" : "files";
  if (canAssign && !row.contractingOwnerId) {
    primaryKind = "assign";
  }

  const actionButton = (kind: ContractingActionKind, label: string, onSelect: () => void) => {
    const primary = kind === primaryKind;
    const Icon = ACTION_ICON[kind];
    return (
      <button
        className={primary && kind !== "files" ? "portal-primary-btn" : "portal-small-btn"}
        key={kind}
        onClick={onSelect}
        type="button"
      >
        <Icon aria-hidden="true" className={primary ? "md:hidden" : undefined} size={14} />
        <span>{label}</span>
      </button>
    );
  };

  const actions = {
    assign: canAssign
      ? actionButton("assign", "Assign", () => openModal("assignQueryTeams", assignTeamsForm(row)))
      : null,
    files: actionButton("files", "Files", () =>
      openModal("commercialFiles", { entityId: queryId, entryPoint: "query" })
    ),
    status: statusAction
      ? actionButton("status", statusAction.label, () =>
          openModal(statusAction.modal, statusAction.initial)
        )
      : null,
  };

  return (
    <QueryRowActions
      label={row.queryCode ?? queryId}
      overflowActions={[
        primaryKind === "files" ? null : actions.files,
        primaryKind === "assign" ? null : actions.assign,
        primaryKind === "status" ? null : actions.status,
        canDeleteQuery(access) ? (
          <DeleteButton
            key="delete"
            label={row.queryCode}
            onClick={() => deleteItem(row.queryCode ?? "", removeQuery, { queryId })}
          />
        ) : null,
      ]}
      primaryAction={actions[primaryKind]}
    />
  );
}
