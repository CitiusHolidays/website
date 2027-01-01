// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import Link from "next/link";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Skeleton } from "@/components/motion-ui/skeleton";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDateTime } from "@/lib/formatDate";
import type { RecoveryRow } from "./recoveryWords";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";
const PLACEHOLDERS = ["first", "second", "third", "fourth"];
const PANES = "grid md:grid-cols-[minmax(15rem,22rem)_minmax(0,1fr)]";
const LIST = "min-w-0 md:border-brand-border md:border-r md:pr-4";
const SIDE_BY_SIDE = "(min-width: 768px)";

function subscribeToWidth(onChange: () => void) {
  const query = window.matchMedia(SIDE_BY_SIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const isSideBySide = () => window.matchMedia(SIDE_BY_SIDE).matches;
const onServer = () => true;

function stateWords({ retry, running, standing }: RecoveryRow) {
  if (standing) {
    return standing;
  }
  if (running) {
    return "On its way again";
  }
  return retry ? "Can be tried again" : "Cannot be tried again here";
}

function Detail({
  busy,
  onRetry,
  row,
  titled,
}: {
  busy: boolean;
  onRetry: () => void;
  row: RecoveryRow;
  /** Beside the list it needs its own title; under its row it has one. */
  titled: boolean;
}) {
  const { advice, href, linkLabel, retry, title, updatedAt, words } = row;
  const action = retry?.kind === "email" ? "Send again" : "Try again";
  return (
    <div className="grid gap-5">
      {titled ? (
        <h2 className="break-words font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight">
          {title}
        </h2>
      ) : null}
      <div>
        <h3 className="font-semibold text-brand-dark text-sm">What happened</h3>
        <p className="mt-1 max-w-[65ch] text-pretty text-brand-dark text-sm">{words}</p>
        <p className={`mt-1 tabular-nums ${META}`}>{formatDisplayDateTime(updatedAt)}</p>
      </div>
      <div>
        <h3 className="font-semibold text-brand-dark text-sm">What to do</h3>
        <p className="mt-1 max-w-[65ch] text-pretty text-brand-dark text-sm">{advice}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {retry ? (
          <Button
            aria-busy={busy || undefined}
            aria-label={`${action}: ${title}`}
            className="portal-small-btn"
            disabled={busy}
            focusableWhenDisabled
            onClick={onRetry}
            type="button"
          >
            {busy ? <Loader2 aria-hidden className="animate-spin" size={15} /> : null}
            {action}
          </Button>
        ) : null}
        {href ? (
          <Link
            aria-label={`${linkLabel}: ${title}`}
            className="portal-quiet-btn pointer-coarse:min-h-11"
            href={href}
            prefetch={false}
          >
            {linkLabel}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

const STEPS = new Map([
  ["ArrowDown", (at: number) => at + 1],
  ["ArrowUp", (at: number) => at - 1],
  ["End", (_at: number, last: number) => last],
  ["Home", () => 0],
]);

/**
 * Short names on the left and the chosen one explained on the right; on a phone it opens under its
 * row. The arrow keys, Home and End walk the names.
 */
export function RecoveryPanes({
  busyId,
  more,
  onRetry,
  rows,
}: {
  busyId: string | null;
  /** The way to older work, at the end of the names. */
  more: ReactNode;
  onRetry: (row: RecoveryRow) => void;
  rows: RecoveryRow[];
}) {
  const beside = useSyncExternalStore(subscribeToWidth, isSideBySide, onServer);
  const listRef = useRef<HTMLUListElement>(null);
  const detailId = useId();
  /** Null once a phone reader closed the open one. */
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [place, setPlace] = useState(0);
  const found = rows.findIndex(({ id }) => id === chosen);
  // A row that was put right leaves the list: the one that takes its place opens.
  const at = found < 0 ? Math.min(place, rows.length - 1) : found;
  const closed = chosen === null && !beside;
  const open = closed ? undefined : rows[at];

  const choose = (index: number) => {
    setChosen(rows[index].id);
    setPlace(index);
  };
  const nameAt = (index: number) =>
    listRef.current?.querySelectorAll<HTMLButtonElement>("[data-recovery-name]")[index];

  // A pressed button goes away with its row, and the browser drops the focus with it.
  const pressed = useRef(false);
  const retry = (row: RecoveryRow) => {
    pressed.current = true;
    onRetry(row);
  };
  const openId = open?.id;
  const keepFocus = useEffectEvent((id: string | undefined) => {
    if (id && pressed.current && document.activeElement === document.body) {
      nameAt(at)?.focus();
    }
    pressed.current = false;
  });
  useEffect(() => keepFocus(openId), [openId]);

  const walk = (event: KeyboardEvent, index: number) => {
    const last = rows.length - 1;
    const step = STEPS.get(event.key);
    if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    event.preventDefault();
    const next = Math.max(0, Math.min(last, step(index, last)));
    nameAt(next)?.focus();
    // Beside the list the text follows; under a row it would push the names about.
    if (beside) {
      choose(next);
    }
  };

  return (
    <div className={PANES}>
      <div className={LIST}>
        <ul aria-label="Stuck work" className="divide-y divide-brand-border" ref={listRef}>
          {rows.map((row, index) => {
            const isOpen = row.id === openId;
            const Mark = isOpen && !beside ? ChevronDown : ChevronRight;
            return (
              <li key={row.id}>
                <button
                  aria-controls={isOpen ? detailId : undefined}
                  aria-current={beside && isOpen ? "true" : undefined}
                  aria-expanded={beside ? undefined : isOpen}
                  className={`portal-press my-1 flex min-h-14 w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-brand-light focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2 ${isOpen ? "bg-brand-light" : ""}`}
                  data-recovery-name
                  onClick={() => {
                    if (isOpen && !beside) {
                      setChosen(null);
                    } else {
                      choose(index);
                    }
                  }}
                  onKeyDown={(event) => walk(event, index)}
                  type="button"
                >
                  <span className="min-w-0">
                    <span className="line-clamp-2 break-words font-medium text-brand-dark text-sm">
                      {row.title}
                    </span>
                    <span className={`mt-0.5 block ${META}`}>{stateWords(row)}</span>
                  </span>
                  <Mark aria-hidden className="shrink-0 text-brand-muted" size={16} />
                </button>
                {isOpen && !beside ? (
                  <section aria-label={row.title} className="px-3 pt-2 pb-5" id={detailId}>
                    <Detail
                      busy={busyId === row.id}
                      onRetry={() => retry(row)}
                      row={row}
                      titled={false}
                    />
                  </section>
                ) : null}
              </li>
            );
          })}
        </ul>
        {more}
      </div>
      {beside && open ? (
        <section
          aria-label={open.title}
          className="min-w-0 self-start py-5 pl-8 lg:sticky lg:top-[calc(var(--portal-chrome-height,0px)+5.5rem)]"
          id={detailId}
        >
          <Detail busy={busyId === open.id} onRetry={() => retry(open)} row={open} titled />
        </section>
      ) : null}
    </div>
  );
}

/** The two panes without a word in them, so nothing moves when the work arrives. */
export function RecoveryLoadingPanes() {
  return (
    <div aria-hidden className={PANES}>
      <ul className={`divide-y divide-brand-border ${LIST}`}>
        {PLACEHOLDERS.map((key) => (
          <li className="my-1 grid min-h-14 content-center gap-2 px-3 py-2.5" key={key}>
            <Skeleton className="h-4 w-44 max-w-full" />
            <Skeleton className="h-3 w-28 max-w-full" />
          </li>
        ))}
      </ul>
      <div className="grid content-start gap-4 py-5 pl-8 max-md:hidden">
        <Skeleton className="h-6 w-64 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
    </div>
  );
}
