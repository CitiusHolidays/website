import Link from "next/link";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/motion-ui/skeleton";

export interface PortalFigure {
  currency?: string | null;
  /** The rows the figure counts. */
  href?: string;
  label: string;
  /** The whole the figure is a part of: "2,063 of 3,435". */
  outOf?: string;
  /** One plain, computed fact about the figure. */
  remark?: ReactNode;
  /** Null holds the figure's place while it loads. */
  value: string | null;
}

/** By number of figures, as whole class names so Tailwind finds them. Six need a wide window. */
const COLUMNS = [
  "",
  "md:grid-cols-1",
  "md:grid-cols-2",
  "md:grid-cols-3",
  "md:grid-cols-2 xl:grid-cols-4",
  "md:grid-cols-3 xl:grid-cols-5",
  "md:grid-cols-3 xl:grid-cols-6",
] as const;
const NARROW_CHARACTER = /[\s,./]/;
/** The currency and its gap, in rem. */
const CURRENCY_ROOM = 2.25;

function textWidth(value: string | null) {
  return [...(value ?? "")].reduce(
    (sum, character) => sum + (NARROW_CHARACTER.test(character) ? 0.32 : 0.7),
    0
  );
}

/** Shrinks a long figure with its own cell instead of cutting or breaking it. */
function fittedSize(ems: number, currency: boolean) {
  const room = currency ? `(100cqi - ${CURRENCY_ROOM}rem)` : "100cqi";
  return `clamp(1rem, calc(${room} / ${Math.max(ems, 1).toFixed(2)}), var(--portal-figure-size))`;
}

function FigureValue({ currency, ems, outOf, value }: PortalFigure & { ems: number }) {
  if (value === null) {
    return <Skeleton className="mt-1 h-[calc(var(--portal-figure-size)*1.25)] w-24 max-w-full" />;
  }
  return (
    <span className="@container mt-1 flex flex-wrap items-baseline gap-x-1">
      <span
        className="whitespace-nowrap font-heading font-semibold text-brand-dark tabular-nums leading-tight group-hover:text-citius-blue"
        style={{ fontSize: fittedSize(ems, Boolean(currency)) }}
      >
        {currency ? (
          <span className="font-medium font-sans text-brand-muted text-sm">{`${currency}\u00a0`}</span>
        ) : null}
        {value}
      </span>
      {outOf ? (
        <span className="whitespace-nowrap text-brand-muted text-sm tabular-nums">{` of ${outOf}`}</span>
      ) : null}
    </span>
  );
}

function FigureCell({ ems, figure }: { ems: number; figure: PortalFigure }) {
  const content = (
    <>
      <span className="text-[length:var(--portal-label-size)] text-brand-muted">
        {figure.label}
      </span>
      <FigureValue {...figure} ems={ems} />
      {figure.remark ? (
        <span className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {figure.remark}
        </span>
      ) : null}
    </>
  );
  const className = "flex h-full flex-col px-4 py-3.5";
  if (figure.href && figure.value !== null) {
    return (
      <Link
        className={`group ${className} -outline-offset-2 hover:bg-portal-accent-soft`}
        href={figure.href}
        prefetch={false}
      >
        {content}
      </Link>
    );
  }
  return <div className={className}>{content}</div>;
}

/** The last figure fills its row, so an uneven count leaves no grey hole. */
function lastCellSpan(count: number, stacked: boolean) {
  const phone = count % 2 === 1 && !stacked ? "max-md:col-span-2" : "";
  return count === 5 ? `${phone} md:max-xl:col-span-2` : phone;
}

/** Up to six figures of one page in one box, and the smaller facts that belong to them under a line. */
export function PortalFigureStrip({
  className = "",
  figures,
  footer,
  label,
  stacked = false,
}: {
  className?: string;
  figures: readonly PortalFigure[];
  footer?: ReactNode;
  /** Names the figures where no heading does. */
  label?: string;
  /** One figure a row on phones, for amounts written in full. */
  stacked?: boolean;
}) {
  // Amounts side by side keep one size: the one the longest of them needs.
  const longestAmount = Math.max(
    0,
    ...figures.map((figure) => (figure.currency ? textWidth(figure.value) : 0))
  );
  return (
    <ul
      aria-label={label}
      className={`grid gap-px overflow-hidden rounded-xl border border-brand-border bg-brand-border ${stacked ? "grid-cols-1" : "grid-cols-2"} ${COLUMNS[figures.length] ?? ""} ${className}`}
    >
      {figures.map((figure, index) => (
        <li
          // Only a figure that opens a list is a white box; a plain one stands on a flat grey.
          className={`min-w-0 ${figure.href ? "bg-portal-panel" : "bg-brand-light"} ${index === figures.length - 1 ? lastCellSpan(figures.length, stacked) : ""}`}
          data-slot="portal-figure"
          key={figure.label}
        >
          <FigureCell
            ems={figure.currency ? longestAmount : textWidth(figure.value)}
            figure={figure}
          />
        </li>
      ))}
      {footer ? (
        <li className="col-span-full flex min-h-9 flex-wrap items-center gap-x-6 gap-y-1 bg-portal-panel px-4 py-1.5 text-[length:var(--portal-meta-size)]">
          {footer}
        </li>
      ) : null}
    </ul>
  );
}
