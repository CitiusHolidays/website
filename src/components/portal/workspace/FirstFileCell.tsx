"use client";

import { FileText, Paperclip } from "lucide-react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { formatConvexError } from "./portalWorkspaceListHelpers";

/** A link inside a row: one line, and a full target where it is tapped on a card. */
export const CELL_LINK =
  "inline-flex min-h-9 max-w-full items-center gap-1.5 text-citius-blue underline-offset-2 hover:underline max-md:-mt-2.5 max-md:min-h-11";

/** One file by name, and how many more there are. Files in the row's actions lists them all. */
export function FirstFileCell({
  document = false,
  name,
  onOpen,
  total = 1,
}: {
  /** The finished document, not a working file. */
  document?: boolean;
  name: string;
  onOpen: () => Promise<void>;
  total?: number;
}) {
  const toast = usePortalToast();
  const Icon = document ? FileText : Paperclip;
  const open = () => {
    onOpen().catch((error) => toast.error(formatConvexError(error, "Unable to open file.")));
  };
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Button className={CELL_LINK} onClick={open} title={name} type="button">
        <Icon aria-hidden className="shrink-0" size={13} />
        <span className="truncate">{name}</span>
      </Button>
      {total > 1 ? (
        <span className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted">
          +{total - 1} more
        </span>
      ) : null}
    </span>
  );
}
