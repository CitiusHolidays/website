"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { mapMutationError } from "@/lib/portal/runMutation";

/** A quiet button beside a section's title. */
export function RecordSectionAction({ label, onSelect }: { label: string; onSelect: () => void }) {
  return (
    <Button className="portal-quiet-btn" onClick={onSelect} type="button">
      {label}
    </Button>
  );
}

export function RecordRows({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-brand-border">{children}</ul>;
}

/** A file by its name, opened in the preview. */
export function RecordFileRow({
  meta,
  name,
  onOpen,
}: {
  meta: string;
  name: string;
  onOpen: () => Promise<void>;
}) {
  const toast = usePortalToast();
  const open = () => {
    onOpen().catch((error) => toast.error(mapMutationError(error, "Unable to open file.")));
  };
  return (
    <li>
      <button className="portal-record-row" onClick={open} type="button">
        <span className="min-w-0 truncate font-medium text-citius-blue" title={name}>
          {name}
        </span>
        <span className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted">
          {meta}
        </span>
      </button>
    </li>
  );
}

/** Another record by its code. A link for those who may open it. */
export function RecordLinkRow({
  code,
  href,
  meta,
}: {
  code?: string;
  href?: string;
  meta?: string;
}) {
  const content = (
    <>
      <span
        className={`shrink-0 font-medium tabular-nums ${href ? "text-citius-blue" : "text-brand-dark"}`}
      >
        {code}
      </span>
      <span className="min-w-0 truncate text-[length:var(--portal-meta-size)] text-brand-muted">
        {meta}
      </span>
    </>
  );
  return (
    <li>
      {href ? (
        <Link className="portal-record-row" href={href} prefetch={false}>
          {content}
        </Link>
      ) : (
        <span className="portal-record-row">{content}</span>
      )}
    </li>
  );
}

/** A record's Job Card by its code. It opens the Job Card for those who may read one. */
export function RecordJobCard({
  code,
  id,
  linked,
}: {
  code?: string;
  id?: string | null;
  /** This person may open Job Cards. */
  linked: boolean;
}) {
  if (!(code && id && linked)) {
    return code;
  }
  return (
    <Link
      className="text-citius-blue underline-offset-2 hover:underline"
      href={`/portal/job-cards/${encodeURIComponent(id)}`}
      prefetch={false}
    >
      {code}
    </Link>
  );
}
