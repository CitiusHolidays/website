"use client";

import { type RefObject, useId } from "react";
import { Button } from "@/components/ui/application-button";
import { useCopyLink } from "./useCopyLink";
import type { MadeLink } from "./usePaymentLinkForm";

/** The link just made, ready to copy. */
export function PaymentLinkMade({
  copyRef,
  made: { amount, customerName, sent, url },
  onDone,
}: {
  copyRef: RefObject<HTMLButtonElement | null>;
  made: MadeLink;
  onDone: () => void;
}) {
  const titleId = useId();
  const { copy, refused } = useCopyLink(url);
  return (
    <section
      aria-label="Link ready"
      className="mb-4 rounded-[var(--portal-control-radius)] border border-brand-border px-4 py-3 starting:opacity-0 transition-opacity duration-(--portal-t-state)"
    >
      <p className="font-semibold text-brand-dark text-sm [overflow-wrap:anywhere]" id={titleId}>
        Link ready: {amount} for {customerName}
      </p>
      <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
        {sent
          ? `Cashfree is sending it by ${sent}.`
          : "Nothing was sent. Copy it and send it to the customer."}
      </p>
      <p className="mt-2 select-all break-all text-brand-dark text-sm">{url}</p>
      {refused ? (
        <p className="mt-1 text-portal-danger text-sm" role="alert">
          Your browser would not copy it. Select the link above and copy it by hand.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          aria-describedby={titleId}
          className="portal-small-btn"
          onClick={copy}
          ref={copyRef}
          type="button"
        >
          Copy link
        </Button>
        <Button className="portal-quiet-btn mr-0" onClick={onDone} type="button">
          Done
        </Button>
      </div>
    </section>
  );
}
