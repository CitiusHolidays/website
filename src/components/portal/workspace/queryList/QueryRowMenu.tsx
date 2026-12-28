"use client";

import { CircleCheck, Copy, FolderOpen, MapIcon, Pencil, Send, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { type OptionalAction, QueryRowActions } from "@/components/portal/QueryRowActions";
import { assignTeamsForm } from "@/lib/portal/assignTeamsForm";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import {
  assignQueryTeamsButtonLabel,
  canShowAssignQueryTeamsButton,
} from "@/lib/portal/permissions";
import { canDeleteQuery } from "@/lib/portal/queryDeletionAccess";
import {
  getQueryPrimaryActionKind,
  type QueryPrimaryActionKind,
} from "@/lib/portal/queryListPresentation";
import { buildQueryStatusAction } from "@/lib/portal/queryStatusAction";
import type { PortalQueryListRow, QueriesViewProps } from "../portalViewTypes";
import { DeleteButton } from "../portalWorkspaceListUi";

type QueryWorkflowKind = Exclude<QueryPrimaryActionKind, null>;

/** The word a table row shows for its main action. Its name, its tooltip and phone cards say it all. */
const ROW_WORD = {
  assign: "Assign",
  status: "Decision",
  submit: "Submit",
} satisfies Record<QueryWorkflowKind, string>;

const WORKFLOW_ICON = {
  assign: UsersRound,
  status: CircleCheck,
  submit: Send,
} satisfies Record<QueryWorkflowKind, typeof Send>;

function RowWord({ label, word }: { label: string; word: string }) {
  const at = label.indexOf(word);
  if (at < 0) {
    return <span>{label}</span>;
  }
  return (
    <span>
      <span className="md:sr-only">{label.slice(0, at)}</span>
      {word}
      <span className="md:sr-only">{label.slice(at + word.length)}</span>
    </span>
  );
}

/** One workflow step: the row's main action, or an entry in its menu. */
function workflowButton(
  kind: QueryWorkflowKind,
  label: string | null | undefined,
  onSelect: () => void,
  primary: boolean
): OptionalAction {
  if (!label) {
    return null;
  }
  const Icon = WORKFLOW_ICON[kind];
  return (
    <button
      className={primary ? "portal-primary-btn" : "portal-small-btn"}
      key={kind}
      onClick={onSelect}
      title={primary ? label : undefined}
      type="button"
    >
      <Icon aria-hidden="true" className={primary ? "md:hidden" : undefined} size={14} />
      {primary ? <RowWord label={label} word={ROW_WORD[kind]} /> : <span>{label}</span>}
    </button>
  );
}

function menuButton(key: string, icon: ReactNode, label: string, onSelect: () => void) {
  return (
    <button className="portal-small-btn" key={key} onClick={onSelect} type="button">
      {icon}
      <span>{label}</span>
    </button>
  );
}

export function QueryRowMenu({
  access,
  deleteItem,
  has,
  openModal,
  removeQuery,
  row,
  submitToContracting,
}: Pick<
  QueriesViewProps,
  "access" | "deleteItem" | "has" | "openModal" | "removeQuery" | "submitToContracting"
> & { row: PortalQueryListRow }) {
  const toast = usePortalToast();
  const queryCode = row.queryCode ?? "";
  const queryId = String(row.id);
  const canManage = has(P.MANAGE_QUERIES);
  const canAssignTeams = canShowAssignQueryTeamsButton(access, row);
  const primaryKind = getQueryPrimaryActionKind({
    canAssignTeams,
    canManageQueries: canManage,
    contractingStatus: row.contractingStatus,
    salesStatus: row.salesStatus,
    submittedToContractingAt: row.submittedToContractingAt,
  });
  const statusAction = primaryKind ? buildQueryStatusAction(row, has) : null;

  const assign = (primary: boolean) =>
    workflowButton(
      "assign",
      canAssignTeams ? assignQueryTeamsButtonLabel(access) : null,
      () => openModal("assignQueryTeams", assignTeamsForm(row)),
      primary
    );
  const status = (primary: boolean) =>
    workflowButton(
      "status",
      statusAction?.label,
      () => {
        if (statusAction) {
          openModal(statusAction.modal, statusAction.initial);
        }
      },
      primary
    );
  const submit = () =>
    workflowButton("submit", "Submit to Contracting", () => submitToContracting({ queryId }), true);
  const copyCode = () =>
    navigator.clipboard.writeText(queryCode).then(
      () => toast.success(`${queryCode} copied.`),
      () => toast.error("Unable to copy the query code.")
    );

  const manage = canManage
    ? [
        menuButton("edit", <Pencil aria-hidden="true" size={14} />, "Edit query", () =>
          openModal("query", { entityId: queryId, focusedDetailType: "query" })
        ),
        menuButton(
          "reference-itinerary",
          <MapIcon aria-hidden="true" size={14} />,
          "Reference Itinerary",
          () => openModal("queryAttachments", { queryCode: row.queryCode, queryId })
        ),
        primaryKind === "status" ? null : status(false),
        primaryKind === "assign" ? null : assign(false),
        canDeleteQuery(access) ? (
          <DeleteButton
            className="portal-danger-btn"
            key="delete"
            label={row.queryCode}
            onClick={() => deleteItem(queryCode, removeQuery, { queryId })}
            type="button"
          />
        ) : null,
      ]
    : [];
  const overflowActions = [
    menuButton("commercial-files", <FolderOpen aria-hidden="true" size={14} />, "Files", () =>
      openModal("commercialFiles", { entityId: queryId, entryPoint: "query" })
    ),
    menuButton("copy", <Copy aria-hidden="true" size={14} />, "Copy query code", copyCode),
    ...manage,
  ];
  if (!primaryKind) {
    return <QueryRowActions label={queryCode} overflowActions={overflowActions} />;
  }
  return (
    <QueryRowActions
      label={queryCode}
      overflowActions={overflowActions}
      primaryAction={{ assign, status, submit }[primaryKind](true)}
    />
  );
}
