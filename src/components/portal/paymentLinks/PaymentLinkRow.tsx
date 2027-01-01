// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useId, useRef } from "react";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { StatusBadge } from "@/components/portal/workspace/portalWorkspaceListUi";
import { Button } from "@/components/ui/application-button";
import type { PaymentLinkFinding } from "@/lib/paymentLinks/contracts";
import {
  BEING_CREATED,
  expiryText,
  type InvoiceSums,
  indiaDay,
  linkStage,
  moneyText,
  otherCurrencyStep,
  PAYMENT_LINK_STAGE_WORDS,
  type PaymentLinkStage,
  paiseText,
  sentToText,
  stageLabel,
  wasPaid,
} from "@/lib/portal/paymentLinkPresentation";
import { useCopyLink } from "./useCopyLink";
import { usePaymentLinkActions } from "./usePaymentLinkActions";

export type PaymentLink = FunctionReturnType<
  typeof api.crm.paymentLinks.listForInvoice
>["links"][number];

const META = "text-[length:var(--portal-meta-size)] text-brand-muted [overflow-wrap:anywhere]";
const CHECKABLE = new Set(["active", "creating"]);

/** What to do about a link that Cashfree did not confirm, did not make or has not closed. */
function nextStep(stage: PaymentLinkStage, manage: boolean) {
  switch (stage) {
    case "creating":
      return manage
        ? "Cashfree has not confirmed this link. Press Check status."
        : "Cashfree has not confirmed this link yet.";
    case "failed":
      return "Cashfree did not make this link, so the customer got nothing.";
    case "not_closed":
      return manage
        ? "Its time is over, but Cashfree had not closed it when it was checked. Press Cancel link."
        : "Its time is over, but Cashfree has not closed it yet.";
    case "unchecked":
      return manage
        ? "It may have been paid just before it expired. Press Check status."
        : "It may have been paid just before it expired. Nobody has checked yet.";
    default:
      return "";
  }
}

/** Steps that a person has to take now. DESIGN.md keeps amber for these. */
const ACT_NOW = new Set<PaymentLinkStage>(["creating", "not_closed", "unchecked"]);

/**
 * Focus goes to the row when the button that had it left with the old status. While a button of the
 * row still has it, the next change may take that one away.
 */
function useKeptFocus(status: string) {
  const rowRef = useRef<HTMLLIElement>(null);
  const seen = useRef(status);
  const held = useRef(false);
  useEffect(() => {
    if (seen.current !== status) {
      seen.current = status;
      const { activeElement } = document;
      if (held.current && activeElement === document.body) {
        rowRef.current?.focus();
      }
      held.current = held.current && (rowRef.current?.contains(activeElement) ?? false);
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
  row,
}: {
  actions: LinkActions;
  amountId: string;
  can: { cancel: boolean; check: boolean; copy: boolean };
  copy: () => void;
  /** Called before an action whose button can leave with the old status. */
  hold: () => void;
  row: () => HTMLElement | null;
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
            actions.cancel(row);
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

function RowFacts({
  link,
  now,
  stage,
  sums,
}: {
  link: PaymentLink;
  now: number;
  stage: PaymentLinkStage;
  sums: InvoiceSums;
}) {
  const money = moneyText(link, sums);
  // Once it is paid, nobody needs to know how it was sent or how long it was open.
  const paid = wasPaid(link, stage);
  const expiry = paid ? "" : expiryText(link, now, stage);
  return (
    <>
      <p className="mt-0.5 text-brand-dark text-sm [overflow-wrap:anywhere]">
        {link.customerName}, {link.purpose}
      </p>
      {money ? <p className="mt-0.5 text-brand-dark text-sm tabular-nums">{money}</p> : null}
      {paid ? null : <p className={`mt-1 ${META}`}>{sentToText(link)}</p>}
      {expiry ? <p className={META}>{expiry}</p> : null}
      <p className={paid ? `mt-1 ${META}` : META}>
        Made by {link.createdByName} on {indiaDay(Date.parse(link.createdAt))}
      </p>
    </>
  );
}

/** The next step, or what the last check said: a check can be from before a payment's notice. */
function rowWords({
  beingCreated,
  link,
  manage,
  note,
  stage,
  sums,
}: {
  beingCreated: boolean;
  link: PaymentLink;
  manage: boolean;
  note: string;
  stage: PaymentLinkStage;
  sums: InvoiceSums;
}) {
  const refundOrAdd = otherCurrencyStep(link, sums);
  if (refundOrAdd) {
    return { act: manage, said: "", step: manage ? refundOrAdd : "" };
  }
  const step = beingCreated || note ? "" : nextStep(stage, manage);
  return { act: manage && ACT_NOW.has(stage), said: note, step };
}

export function PaymentLinkRow({
  beingCreated,
  link,
  manage,
  now: tick,
  onFinding,
  sums,
}: {
  /** This person's request for it is still on its way. */
  beingCreated: boolean;
  link: PaymentLink;
  manage: boolean;
  now: number;
  /** What a check just learned, for the line above the list. */
  onFinding: (finding: PaymentLinkFinding | null) => void;
  sums: InvoiceSums;
}) {
  const amountId = useId();
  const actions = usePaymentLinkActions(link, tick, onFinding);
  const { copy, refused } = useCopyLink(link.url);
  const { answeredAt, finding, note } = actions;
  // An answer can be newer than the clock's last tick and than the list.
  const now = Math.max(tick, answeredAt);
  const checkedAfterEnd = link.checkedAfterEnd || answeredAt >= Date.parse(link.expiresAt);
  const stage = linkStage({ ...link, checkedAfterEnd }, now, finding);
  const { hold, rowRef } = useKeptFocus(`${link.status} ${stage}`);
  const { act, said, step } = rowWords({ beingCreated, link, manage, note, stage, sums });
  const can = {
    // Past its time only after a check that left it open: Cashfree can then still close it.
    cancel: link.canCancel && (stage === "active" || stage === "not_closed"),
    check: manage && !beingCreated && CHECKABLE.has(link.status) && !link.paidInOtherCurrency,
    copy: manage && stage === "active" && Boolean(link.url),
  };
  return (
    <li
      className="py-3.5 outline-none first:pt-0 last:pb-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue"
      ref={rowRef}
      tabIndex={-1}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="font-semibold text-brand-dark text-sm tabular-nums" id={amountId}>
          {paiseText(link.amountMinor)}
        </span>
        <StatusBadge
          domain="paymentLink"
          label={beingCreated ? undefined : stageLabel(stage, link.paidInOtherCurrency)}
          status={beingCreated ? BEING_CREATED : PAYMENT_LINK_STAGE_WORDS[stage]}
        />
      </div>
      <RowFacts link={link} now={now} stage={stage} sums={sums} />
      {step ? (
        <p className={`mt-2 text-sm ${act ? "text-portal-attention" : "text-brand-dark"}`}>
          {step}
        </p>
      ) : null}
      <RowNotes failed={actions.failed} note={said} refusedUrl={refused ? link.url : null} />
      <RowActions
        actions={actions}
        amountId={amountId}
        can={can}
        copy={copy}
        hold={hold}
        row={() => rowRef.current}
      />
    </li>
  );
}
