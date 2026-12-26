// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useId, useRef } from "react";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { StatusBadge } from "@/components/portal/workspace/portalWorkspaceListUi";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDate } from "@/lib/formatDate";
import {
  BEING_CREATED,
  expiryText,
  moneyText,
  PAYMENT_LINK_WORDS,
  paiseText,
  sentToText,
  shownStatus,
} from "@/lib/portal/paymentLinkPresentation";
import { useCopyLink } from "./useCopyLink";
import { usePaymentLinkActions } from "./usePaymentLinkActions";

export type PaymentLink = FunctionReturnType<
  typeof api.crm.paymentLinks.listForInvoice
>["links"][number];

const META = "text-[length:var(--portal-meta-size)] text-brand-muted [overflow-wrap:anywhere]";
const CHECKABLE = new Set(["active", "creating"]);

/** What to do about a link that Cashfree did not confirm, or did not make. */
function nextStep(status: PaymentLink["status"], manage: boolean) {
  if (status === "creating") {
    return manage
      ? "Cashfree has not confirmed this link. Press Check status."
      : "Cashfree has not confirmed this link yet.";
  }
  return status === "failed" ? "Cashfree did not make this link, so the customer got nothing." : "";
}

/** Focus goes to the row when the button that had it left with the old status. */
function useKeptFocus(status: string) {
  const rowRef = useRef<HTMLLIElement>(null);
  const seen = useRef(status);
  const held = useRef(false);
  useEffect(() => {
    if (seen.current !== status) {
      seen.current = status;
      if (held.current && document.activeElement === document.body) {
        rowRef.current?.focus();
      }
      held.current = false;
    }
  }, [status]);
  const hold = () => {
    held.current = true;
  };
  return { hold, rowRef };
}

export function PaymentLinkRow({
  beingCreated,
  link,
  manage,
  now,
}: {
  /** This person's request for it is still on its way. */
  beingCreated: boolean;
  link: PaymentLink;
  manage: boolean;
  now: number;
}) {
  const amountId = useId();
  const actions = usePaymentLinkActions(link);
  const { copy, refused } = useCopyLink(link.url);
  const status = shownStatus(link, now);
  const { hold, rowRef } = useKeptFocus(status);
  const payable = status === "active";
  const money = moneyText(link);
  const step = beingCreated || actions.note ? "" : nextStep(status, manage);
  const canCheck = manage && !beingCreated && CHECKABLE.has(link.status);
  const canCopy = manage && payable && Boolean(link.url);
  const canCancel = payable && link.canCancel;
  return (
    <li className="py-3.5 outline-none first:pt-0 last:pb-0" ref={rowRef} tabIndex={-1}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="font-semibold text-brand-dark text-sm tabular-nums" id={amountId}>
          {paiseText(link.amountMinor)}
        </span>
        <StatusBadge
          domain="paymentLink"
          status={beingCreated ? BEING_CREATED : PAYMENT_LINK_WORDS[status]}
        />
      </div>
      <p className="mt-0.5 text-brand-dark text-sm [overflow-wrap:anywhere]">
        {link.customerName}, {link.purpose}
      </p>
      {money ? <p className="mt-0.5 text-brand-dark text-sm tabular-nums">{money}</p> : null}
      <p className={`mt-1 ${META}`}>{sentToText(link.sentTo)}</p>
      <p className={META}>{expiryText(link, now)}</p>
      <p className={META}>
        Made by {link.createdByName} on {formatDisplayDate(link.createdAt)}
      </p>
      {step ? <p className="mt-2 text-brand-dark text-sm">{step}</p> : null}
      <p className="mt-2 text-brand-dark text-sm empty:hidden" role="status">
        {actions.note}
      </p>
      {actions.failed ? (
        <p className="mt-2 text-portal-danger text-sm" role="alert">
          {actions.failed}
        </p>
      ) : null}
      {refused ? (
        <p className="mt-2 text-sm" role="alert">
          <span className="text-portal-danger">
            Your browser would not copy it. Select the link and copy it by hand:
          </span>{" "}
          <span className="select-all break-all text-brand-dark">{link.url}</span>
        </p>
      ) : null}
      {canCopy || canCheck || canCancel ? (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {canCopy ? (
            <Button
              aria-describedby={amountId}
              className="portal-small-btn"
              onClick={copy}
              type="button"
            >
              Copy link
            </Button>
          ) : null}
          {canCheck ? (
            <Button
              aria-busy={actions.checking || undefined}
              aria-describedby={amountId}
              className="portal-small-btn"
              disabled={actions.checking}
              focusableWhenDisabled
              onClick={() => {
                hold();
                actions.check();
              }}
              type="button"
            >
              <SteadyLabel label="Check status" saving={actions.checking} savingLabel="Checking…" />
            </Button>
          ) : null}
          {canCancel ? (
            <Button
              aria-describedby={amountId}
              className="portal-danger-btn"
              disabled={actions.checking}
              onClick={() => {
                hold();
                actions.cancel();
              }}
              type="button"
            >
              Cancel link
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
