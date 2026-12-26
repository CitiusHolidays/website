"use client";

import { Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import { Button, type ButtonProps } from "@/components/ui/application-button";
import { Badge as ApplicationBadge } from "@/components/ui/application-status";
import { displayPortalTerm } from "@/lib/portal/productTerminology";
import {
  getStatusPresentation,
  type SemanticTone,
  type StatusDomain,
} from "@/lib/portal/statusTones";
import { hasOwnKey } from "@/lib/runtimeValues";

const BADGE_TONES = {
  amber: "bg-portal-attention-soft text-portal-attention",
  blue: "bg-portal-accent-soft text-citius-blue",
  gray: "bg-brand-light text-brand-muted",
  green: "bg-portal-success-soft text-portal-success",
  red: "bg-portal-danger-soft text-portal-danger",
} satisfies Record<string, string>;

/**
 * Amber says "needs attention" and nothing else, so work that is moving along is blue. Purple has no
 * meaning of its own: those statuses take the colour of what they mean.
 */
const SEMANTIC_TONES = {
  danger: "red",
  info: "blue",
  neutral: "gray",
  positive: "green",
  progress: "blue",
  warning: "amber",
} satisfies Record<SemanticTone, keyof typeof BADGE_TONES>;

function badgeToneClass(tone: string, semanticTone?: SemanticTone): string {
  if (semanticTone && (semanticTone === "progress" || tone === "purple")) {
    return BADGE_TONES[SEMANTIC_TONES[semanticTone]];
  }
  return hasOwnKey(BADGE_TONES, tone) ? BADGE_TONES[tone] : BADGE_TONES.gray;
}

interface BadgeProps {
  label: ReactNode;
  meaning?: string;
  semanticTone?: SemanticTone;
  tone?: string;
}

export function Badge({ label, meaning, semanticTone, tone = "gray" }: BadgeProps) {
  // A badge is a label, not an announcement: a list of them must not fill the page with live regions.
  const explained = meaning && meaning !== String(label ?? "") ? meaning : undefined;
  const badge = (
    <ApplicationBadge
      aria-label={explained}
      className={`max-w-full whitespace-nowrap border-0 px-2 py-0.5 font-medium text-xs ${badgeToneClass(tone, semanticTone)}`}
      data-slot="portal-badge"
      data-status-tone={semanticTone}
      role={explained ? "img" : undefined}
    >
      {label}
    </ApplicationBadge>
  );
  return explained ? <PortalTooltip content={explained}>{badge}</PortalTooltip> : badge;
}

interface StatusBadgeProps {
  domain: StatusDomain;
  label?: string;
  status: string | null | undefined;
}

export function StatusBadge({ domain, label, status }: StatusBadgeProps) {
  const presentation = getStatusPresentation(domain, status);
  const displayLabel = displayPortalTerm(label ?? status) || "—";
  return (
    <Badge
      label={displayLabel}
      meaning={presentation.meaning}
      semanticTone={presentation.semanticTone}
      tone={presentation.badgeTone}
    />
  );
}

/** A status that is being replaced keeps its place under the word for the wait, so no column moves. */
export function StatusOrWait({ children, waiting }: { children: ReactNode; waiting?: string }) {
  return (
    <span className="inline-grid justify-items-start *:col-start-1 *:row-start-1">
      <span className={waiting ? "invisible" : ""}>{children}</span>
      {waiting ? (
        <span>
          <Badge label={waiting} />
        </span>
      ) : null}
    </span>
  );
}

interface EditButtonProps extends Omit<ButtonProps, "children"> {
  label?: ReactNode;
}

export function EditButton({ className, label = "Edit", ...buttonProps }: EditButtonProps) {
  return (
    <Button {...buttonProps} className={className || "portal-small-btn"} type="button">
      {label}
    </Button>
  );
}

interface DeleteButtonProps extends Omit<ButtonProps, "children"> {
  label?: ReactNode;
}

export function DeleteButton({ className, label, ...buttonProps }: DeleteButtonProps) {
  return (
    <Button
      {...buttonProps}
      aria-label={`Delete ${String(label ?? "item")}`}
      className={className || "portal-danger-btn"}
      type="button"
    >
      <Trash2 size={13} />
      Delete
    </Button>
  );
}

interface PanelProps {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  subtitle?: ReactNode;
  title: ReactNode;
}

/** A titled section of a page. The page is already one white panel, so this adds no box of its own. */
export function Panel({ title, subtitle = "", children, className = "", action }: PanelProps) {
  return (
    <section
      className={`border-brand-border border-t pt-5 [:not(.grid)>&:first-child]:border-t-0 [:not(.grid)>&:first-child]:pt-0 ${className}`}
      data-slot="portal-panel"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading font-semibold text-base text-brand-dark">{title}</h2>
          {subtitle ? (
            <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
              {subtitle}
            </p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function DashboardSectionHeading({ title, detail }: { detail?: string; title: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <h3 className="font-heading font-semibold text-base text-brand-dark">{title}</h3>
      {detail ? <p className="text-brand-muted text-xs">{detail}</p> : null}
    </div>
  );
}
