// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { Skeleton } from "@/components/motion-ui/skeleton";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDateTime } from "@/lib/formatDate";
import type { RecoveryRow } from "./recoveryWords";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";
const PLACEHOLDERS = ["first", "second", "third"];

export interface RecoveryRowsProps {
  busyId: string | null;
  onRetry: (row: RecoveryRow) => void;
  rows: RecoveryRow[] | undefined;
}

export function RetryButton({
  busy,
  onPress,
  row,
}: {
  busy: boolean;
  onPress: () => void;
  row: RecoveryRow;
}) {
  const words = row.retry?.kind === "email" ? "Send again" : "Try again";
  return (
    <Button
      aria-busy={busy || undefined}
      aria-label={`${words}: ${row.title}`}
      className="portal-small-btn"
      disabled={busy}
      focusableWhenDisabled
      onClick={onPress}
      type="button"
    >
      {busy ? <Loader2 aria-hidden className="animate-spin" size={15} /> : null}
      {words}
    </Button>
  );
}

function Row({ busy, onPress, row }: { busy: boolean; onPress: () => void; row: RecoveryRow }) {
  const { advice, href, linkLabel, retry, title, updatedAt, words } = row;
  return (
    <li className="grid gap-x-6 gap-y-2 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="min-w-0 break-words font-medium text-brand-dark text-sm">{title}</h2>
          <span className={`tabular-nums ${META}`}>{formatDisplayDateTime(updatedAt)}</span>
        </div>
        <p className="mt-1 max-w-[70ch] text-pretty text-brand-dark text-sm">{words}</p>
        <p className={`mt-1 max-w-[80ch] text-pretty ${META}`}>{advice}</p>
      </div>
      <div className="flex items-center gap-2 max-md:justify-start">
        {retry ? <RetryButton busy={busy} onPress={onPress} row={row} /> : null}
        {href ? (
          <Link
            aria-label={`${linkLabel}: ${title}`}
            className="portal-quiet-btn mr-0! pointer-coarse:min-h-11"
            href={href}
            prefetch={false}
          >
            {linkLabel}
          </Link>
        ) : null}
      </div>
    </li>
  );
}

export function RecoveryRowsLoading() {
  return (
    <ul aria-hidden className="divide-y divide-brand-border">
      {PLACEHOLDERS.map((key) => (
        <li className="grid gap-2 py-4" key={key}>
          <Skeleton className="h-4 w-56 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
          <Skeleton className="h-3 w-80 max-w-full" />
        </li>
      ))}
    </ul>
  );
}

export function RecoveryRows({ busyId, onRetry, rows }: RecoveryRowsProps) {
  return rows ? (
    <ul aria-label="Stuck work" className="divide-y divide-brand-border">
      {rows.map((row) => (
        <Row busy={busyId === row.id} key={row.id} onPress={() => onRetry(row)} row={row} />
      ))}
    </ul>
  ) : (
    <RecoveryRowsLoading />
  );
}
