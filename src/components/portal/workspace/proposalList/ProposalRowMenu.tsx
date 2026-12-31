"use client";

import { FolderOpen, Pencil, Send, UserMinus, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import type { PortalProposalListRow, ProposalsViewProps } from "../portalViewTypes";
import { DeleteButton } from "../portalWorkspaceListUi";
import { proposalActions } from "./proposalActions";

function menuButton(
  key: string,
  icon: ReactNode,
  label: string,
  onSelect: (() => void) | null,
  spoken?: string
) {
  return onSelect ? (
    <button
      aria-label={spoken}
      className="portal-small-btn"
      key={key}
      onClick={onSelect}
      type="button"
    >
      {icon}
      <span>{label}</span>
    </button>
  ) : null;
}

/** While a linked query waits, the next step is Sales. Everything else leads with its files. */
export function ProposalRowMenu({
  canManage,
  deleteItem,
  openModal,
  removeProposal,
  row,
  sendProposalToSales,
}: Pick<
  ProposalsViewProps,
  "deleteItem" | "openModal" | "removeProposal" | "sendProposalToSales"
> & { canManage: boolean; row: PortalProposalListRow }) {
  const proposalId = String(row.id);
  const label = row.proposalCode ?? proposalId;
  const { edit, invite, openFiles, sendsToSales, unshare } = proposalActions(row, {
    openModal,
    sendProposalToSales,
  });
  const files = (
    <button className="portal-small-btn" key="files" onClick={openFiles} type="button">
      <FolderOpen aria-hidden="true" className="md:hidden" size={14} />
      <span>Files</span>
    </button>
  );
  if (!canManage) {
    return <QueryRowActions label={label} primaryAction={files} />;
  }

  const [next, ...later] = sendsToSales;
  const handoff = next ? (
    <button
      aria-label={`Send to Sales for ${next.queryCode}`}
      className="portal-primary-btn"
      onClick={next.send}
      title="Send to Sales"
      type="button"
    >
      <Send aria-hidden="true" className="md:hidden" size={14} />
      <span>
        Send<span className="md:sr-only"> to Sales</span>
        {next.forQuery}
      </span>
    </button>
  ) : null;
  return (
    <QueryRowActions
      label={label}
      overflowActions={[
        ...later.map(({ forQuery, queryId, send }) =>
          menuButton(
            `send-${queryId}`,
            <Send aria-hidden="true" size={14} />,
            `Send to Sales${forQuery}`,
            send
          )
        ),
        handoff
          ? menuButton("files", <FolderOpen aria-hidden="true" size={14} />, "Files", openFiles)
          : null,
        menuButton("edit", <Pencil aria-hidden="true" size={14} />, "Edit", edit),
        menuButton(
          "invite",
          <UserPlus aria-hidden="true" size={14} />,
          "Invite Cont.",
          invite,
          "Invite Contracting"
        ),
        menuButton("unshare", <UserMinus aria-hidden="true" size={14} />, "Unshare", unshare),
        row.canDelete ? (
          <DeleteButton
            key="delete"
            label={row.proposalCode}
            onClick={() => deleteItem(row.proposalCode ?? "", removeProposal, { proposalId })}
          />
        ) : null,
      ]}
      primaryAction={handoff ?? files}
    />
  );
}
