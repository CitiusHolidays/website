"use client";

import { CheckCircle2, Loader2 } from "lucide-react";
import type { ReactNode } from "react";

export type MultiStateButtonState = "idle" | "saving" | "saved" | "error";

export interface MultiStateButtonProps {
  children: string;
  className?: string;
  disabled?: boolean;
  idleIcon?: ReactNode;
  savedLabel?: string;
  savingLabel?: string;
  state: MultiStateButtonState;
  type?: "button" | "submit";
  [key: `data-${string}`]: string | undefined;
}

const STATES = ["idle", "saving", "saved", "error"] as const;

/**
 * A button that says what it is doing. After a failed save it says again what it does, as the
 * message above it asks for exactly that. Every label lies in the same place and the widest one sets the
 * width, so the button beside it stays under the pointer when the words change. The labels that wait
 * their turn are drawn by CSS, so they are in neither the text nor the accessible name.
 */
export function MultiStateButton({
  children,
  className = "portal-primary-btn",
  disabled = false,
  idleIcon,
  savedLabel = "Saved",
  savingLabel = children,
  state,
  type = "button",
  ...rest
}: MultiStateButtonProps) {
  const labels = { error: children, idle: children, saved: savedLabel, saving: savingLabel };
  const check = <CheckCircle2 aria-hidden size={16} />;
  const restingIcon = idleIcon === undefined ? check : idleIcon;
  const icons = {
    error: restingIcon,
    idle: restingIcon,
    saved: check,
    saving: <Loader2 aria-hidden className={state === "saving" ? "animate-spin" : ""} size={16} />,
  };
  return (
    <button className={className} disabled={disabled || state === "saving"} type={type} {...rest}>
      <span className="grid *:col-start-1 *:row-start-1 *:inline-flex *:items-center *:justify-center *:gap-2">
        {STATES.map((name) =>
          name === state ? (
            <span key={name}>
              {icons[name]}
              {labels[name]}
            </span>
          ) : (
            <span
              aria-hidden
              className="invisible after:content-[attr(data-label)]"
              data-label={labels[name]}
              key={name}
            >
              {icons[name]}
            </span>
          )
        )}
      </span>
    </button>
  );
}
