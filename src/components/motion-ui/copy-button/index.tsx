"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface PortalCopyButtonProps {
  "aria-label"?: string;
  className?: string;
  label?: string;
  value: string;
}

export function PortalCopyButton({
  "aria-label": ariaLabel,
  className = "",
  label,
  value,
}: PortalCopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    },
    []
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      aria-label={ariaLabel ?? (label ? `Copy ${label}` : "Copy to clipboard")}
      className={`portal-press inline-flex min-h-8 items-center gap-1.5 rounded-md border border-brand-border/80 bg-white px-2 py-1 font-medium text-brand-muted text-xs hover:border-citius-blue/30 hover:text-citius-blue ${className}`}
      onClick={handleCopy}
      type="button"
    >
      {label ? <span className="text-brand-dark tabular-nums">{label}</span> : null}
      <span className="grid *:col-start-1 *:row-start-1 *:transition-opacity *:duration-[var(--portal-t-press)] *:ease-[var(--portal-ease-out)]">
        <Copy
          aria-hidden
          className={`motion-reduce-spatial ${copied ? "opacity-0" : ""}`}
          size={14}
        />
        <Check
          aria-hidden
          className={`motion-reduce-spatial ${copied ? "" : "opacity-0"}`}
          size={14}
        />
      </span>
      <span className="sr-only">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}
