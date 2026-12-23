"use client";

import Link from "next/link";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { ShortText } from "@/components/portal/ShortText";
import { SteadyLabel } from "@/components/portal/SteadyLabel";

/**
 * One thing that waits: what it is, one line of facts, one remark with its whole text (or, in its
 * place, the stage it is in) and what can be done here.
 * On a phone the actions sit under the text and the rest of the row opens the record.
 */
export function HomeQueueRow({
  actions,
  amount,
  detail,
  href,
  remark,
  remarkTone,
  saving,
  stage,
  title,
}) {
  return (
    <li
      className={`relative flex flex-wrap items-center gap-x-6 gap-y-3 py-3 ${saving ? "portal-saving" : ""}`}
    >
      <div className="min-w-0 flex-1 basis-64">
        <Link
          className="font-medium text-brand-dark text-sm hover:text-citius-blue hover:underline max-sm:after:absolute max-sm:after:inset-0"
          href={href}
          prefetch={false}
        >
          {title}
        </Link>
        {detail ? (
          <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">{detail}</p>
        ) : null}
      </div>
      {amount || remark || stage ? (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 sm:flex-col sm:items-end">
          {amount ? (
            <span className="font-medium text-brand-dark text-sm tabular-nums">{amount}</span>
          ) : null}
          {remark || stage ? (
            <span
              className={`text-[length:var(--portal-meta-size)] tabular-nums ${remarkTone === "attention" ? "font-medium text-portal-attention" : "text-brand-muted"}`}
            >
              {stage ?? <ShortText {...remark} />}
            </span>
          ) : null}
        </div>
      ) : null}
      {actions ? (
        <div className="relative flex flex-wrap gap-2 max-sm:w-full">{actions}</div>
      ) : null}
    </li>
  );
}

/**
 * A second record named in a row's facts. On touch it takes 44px, most of it from the empty line
 * below, and lies over the title's link, which covers the rest of the row.
 */
export function HomeDetailLink({ children, href }) {
  return (
    <Link
      className="pointer-coarse:-mt-1 pointer-coarse:-mb-5 pointer-coarse:inline-block pointer-coarse:pt-1 pointer-coarse:pb-5 hover:text-citius-blue hover:underline max-sm:relative"
      href={href}
      prefetch={false}
    >
      {children}
    </Link>
  );
}

export function HomeQueueList({ children }) {
  return <ul className="mt-2 divide-y divide-brand-border">{children}</ul>;
}

/** What a row can do: its main action as a button, the others in the menu the lists have. */
export function HomeRowActions({ main, more, name }) {
  return (
    <QueryRowActions
      label={name}
      overflowActions={more.map((action) => (
        // A plain button: the menu adds its own click, role and ref to it.
        <button
          aria-label={action.name}
          className={action.danger ? "portal-danger-btn" : "portal-small-btn"}
          disabled={action.disabled}
          key={action.label}
          onClick={action.onClick}
          type="button"
        >
          {action.label}
        </button>
      ))}
      primaryAction={main ? <HomeAction {...main} /> : null}
    />
  );
}

export function HomeAction({ className = "", disabled, label, name, onClick, saving }) {
  return (
    <button
      aria-label={name}
      className={`portal-small-btn whitespace-nowrap max-sm:flex-auto max-lg:min-h-11 ${className}`}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {saving === undefined ? label : <SteadyLabel label={label} saving={saving} />}
    </button>
  );
}
