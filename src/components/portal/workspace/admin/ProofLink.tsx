"use client";

import { Paperclip } from "lucide-react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import type { ExpensesViewProps, PortalExpenseListRow } from "../portalViewTypes";
import { formatConvexError, openQueryAttachment } from "../portalWorkspaceListHelpers";

/** Opens the bill of an expense: a paperclip in the table, its file name on a phone card. */
export function ProofLink({
  getExpenseAttachmentUrl,
  proof,
}: {
  getExpenseAttachmentUrl: ExpensesViewProps["getExpenseAttachmentUrl"];
  proof: NonNullable<PortalExpenseListRow["proofAttachment"]>;
}) {
  const toast = usePortalToast();
  const open = () => {
    openQueryAttachment(proof.id, getExpenseAttachmentUrl, "expense").catch((error) =>
      toast.error(formatConvexError(error, "Unable to open file."))
    );
  };
  return (
    <Button
      aria-label={`Open proof ${proof.fileName}`}
      className="inline-flex min-h-9 min-w-9 max-w-full items-center gap-1.5 text-citius-blue underline-offset-2 hover:underline max-md:-mt-2.5 max-md:min-h-11"
      onClick={open}
      title={proof.fileName}
      type="button"
    >
      <Paperclip aria-hidden className="shrink-0" size={15} />
      <span className="truncate md:hidden">{proof.fileName}</span>
    </Button>
  );
}
