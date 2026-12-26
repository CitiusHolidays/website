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
  endedUnsettled,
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

/** What to do about a link that Cashfree did not confirm, did not make or has not closed. */
function nextStep(link: PaymentLink, manage: boolean, now: number) {
  const { status } = link;
  if (status === "creating") {
    return manage
      ? "Cashfree has not confirmed this link. Press Check status."
      : "Cashfree has not confirmed this link yet.";
  }
  if (manage && endedUnsettled(link, now)) {
    return "It may have been paid just before it expired. Press Check status.";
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

type LinkActions = ReturnType<typeof usePaymentLinkActions>;

/** The buttons a link's status allows. */
function RowActions({
  actions,
  amountId,
  can,
  copy,
  hold,
}: {
  actions: LinkActions;
  amountId: string;
  can: { cancel: boolean; check: boolean; copy: boolean };
  copy: () => void;
  /** Called before an action whose button can leave with the old status. */
  hold: () => void;
}) {
  if (!(can.copy || can.check || can.cancel)) {
    return null;
  }
  const { checking } = actions;
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      {can.copy ? (
        <Button
          aria-describedby={amountId}
          className="portal-small-btn"
          onClick={copy}
          type="button"
        >
          Copy link
        </Button>
      ) : null}
      {can.check ? (
        <Button
          aria-busy={checking || undefined}
          aria-describedby={amountId}
          className="portal-small-btn"
          disabled={checking}
          focusableWhenDisabled
          onClick={() => {
            hold();
            actions.check();
          }}
          type="button"
        >
          <SteadyLabel label="Check status" saving={checking} savingLabel="Checking…" />
        </Button>
      ) : null}
      {can.cancel ? (
        <Button
          aria-describedby={amountId}
          className="portal-danger-btn"
          disabled={checking}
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
  );
}

/** What the last press said. */
function RowNotes({
  failed,
  note,
  refusedUrl,
}: {
  failed: string;
  note: string;
  /** The link, when the browser would not copy it. */
  refusedUrl: string | null;
}) {
  return (
    <>
      <p className="mt-2 text-brand-dark text-sm empty:hidden" role="status">
        {note}
      </p>
      {failed ? (
        <p className="mt-2 text-portal-danger text-sm" role="alert">
          {failed}
        </p>
      ) : null}
      {refusedUrl ? (
        <p className="mt-2 text-sm" role="alert">
          <span className="text-portal-danger">
            Your browser would not copy it. Select the link and copy it by hand:
          </span>{" "}
          <span className="select-all break-all text-brand-dark">{refusedUrl}</span>
        </p>
      ) : null}
    </>
  );
}

function RowFacts({ link, now }: { link: PaymentLink; now: number }) {
  const money = moneyText(link);
  const expiry = expiryText(link, now);
  return (
    <>
      <p className="mt-0.5 text-brand-dark text-sm [overflow-wrap:anywhere]">
        {link.customerName}, {link.purpose}
      </p>
      {money ? <p className="mt-0.5 text-brand-dark text-sm tabular-nums">{money}</p> : null}
      <p className={`mt-1 ${META}`}>{sentToText(link)}</p>
      {expiry ? <p className={META}>{expiry}</p> : null}
      <p className={META}>
        Made by {link.createdByName} on {formatDisplayDate(link.createdAt)}
      </p>
    </>
  );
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
  const { hold, rowRef } = useKeptFocus(`${link.status} ${status}`);
  const payable = status === "active";
  const step = beingCreated || actions.note ? "" : nextStep(link, manage, now);
  const can = {
    // Past its time only after a check that left it open: Cashfree can then still close it.
    cancel: link.canCancel && (payable || Boolean(actions.note)),
    check: manage && !beingCreated && CHECKABLE.has(link.status),
    copy: manage && payable && Boolean(link.url),
  };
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
      <RowFacts link={link} now={now} />
      {step ? <p className="mt-2 text-brand-dark text-sm">{step}</p> : null}
      <RowNotes
        failed={actions.failed}
        note={actions.note}
        refusedUrl={refused ? link.url : null}
      />
      <RowActions actions={actions} amountId={amountId} can={can} copy={copy} hold={hold} />
    </li>
  );
}
