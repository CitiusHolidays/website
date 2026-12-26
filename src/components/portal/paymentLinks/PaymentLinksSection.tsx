// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { type RefObject, useRef } from "react";
import { RecordRows } from "@/components/portal/record/RecordParts";
import { RecordSection } from "@/components/portal/record/RecordSection";
import { useRecordFrame } from "@/components/portal/record/recordDrawerContext";
import type { PortalInvoiceListRow } from "@/components/portal/workspace/portalViewTypes";
import { useActiveOperationReferenceNow } from "@/components/portal/workspace/usePortalReferenceClock";
import { Button } from "@/components/ui/application-button";
import { endedUnsettled, type LeftToAsk, leftToAsk } from "@/lib/portal/paymentLinkPresentation";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PaymentLinkForm } from "./PaymentLinkForm";
import { PaymentLinkMade } from "./PaymentLinkMade";
import { type PaymentLink, PaymentLinkRow } from "./PaymentLinkRow";
import { type MadeLink, type PaymentLinkFormState, usePaymentLinkForm } from "./usePaymentLinkForm";

type LinkInvoice = Pick<PortalInvoiceListRow, "balanceAmount" | "clientName" | "invoiceNumber">;

interface LinksAnswer {
  canManage: boolean;
  enabled: boolean;
  links: PaymentLink[];
}

const TITLE = "Payment links";
const ADDED_BY_ITSELF =
  "Money paid on a link is added to this invoice by itself. Do not type it in too.";
const SWITCHED_OFF =
  "New links are switched off. An Admin can turn on “Cashfree payment links” in Settings, under Live feature controls.";

const CHECK_FIRST =
  "A link below has expired, but it may have been paid just before. Press Check status on it before you make a new one.";

/** Why there is no New link button, or what the button is for. "" when the links say enough. */
function stateLine({ canManage, enabled, links }: LinksAnswer, left: LeftToAsk, now: number) {
  const { length } = links;
  if (!canManage) {
    return length === 0 ? "No payment links yet." : "";
  }
  if (!enabled) {
    return SWITCHED_OFF;
  }
  if (!left.canAsk) {
    if (left.balanceMinor === 0 || left.openMinor === 0) {
      return "This invoice has nothing left to ask for.";
    }
    return links.some((link) => endedUnsettled(link, now))
      ? CHECK_FIRST
      : "Open links already ask for everything this invoice still owes.";
  }
  return length === 0
    ? "No payment links yet. Make one to ask the customer for all or part of the balance."
    : "";
}

function Loading() {
  return (
    <RecordSection title={TITLE}>
      <div aria-busy="true" role="status">
        <span className="sr-only">Loading payment links…</span>
        <div
          aria-hidden="true"
          className="h-4 w-2/3 animate-pulse rounded bg-brand-border/60 motion-reduce:animate-none"
        />
      </div>
    </RecordSection>
  );
}

/** The payment links of one invoice: what was asked for, whether it was paid, and a new one. */
export function PaymentLinksSection({ id, invoice }: { id: string; invoice: LinkInvoice }) {
  const answer = useTrackedQuery(api.crm.paymentLinks.listForInvoice, { invoiceId: id });
  return answer ? <PaymentLinks answer={answer} id={id} invoice={invoice} /> : <Loading />;
}

function LinkList({
  apart,
  links,
  manage,
  now,
  sending,
}: {
  /** Sets the list off from the form above it. */
  apart: boolean;
  links: readonly PaymentLink[];
  manage: boolean;
  now: number;
  /** A new link's request is on its way: it is the newest one here. */
  sending: boolean;
}) {
  return links.length > 0 ? (
    <div className={apart ? "mt-6 border-brand-border border-t pt-3.5" : ""}>
      <RecordRows>
        {links.map((link, index) => (
          <PaymentLinkRow
            beingCreated={sending && index === 0 && link.status === "creating"}
            key={link.id}
            link={link}
            manage={manage}
            now={now}
          />
        ))}
      </RecordRows>
    </div>
  ) : null;
}

/** The form for a new link, or the link it just made. */
function NewLink({
  copyRef,
  edit,
  formRef,
  left,
  made,
  onDone,
}: {
  copyRef: RefObject<HTMLButtonElement | null>;
  edit: Omit<PaymentLinkFormState, "made">;
  formRef: RefObject<HTMLFormElement | null>;
  left: LeftToAsk;
  made: MadeLink | null;
  onDone: () => void;
}) {
  if (edit.editing) {
    return <PaymentLinkForm edit={edit} formRef={formRef} left={left} />;
  }
  return made ? <PaymentLinkMade copyRef={copyRef} made={made} onDone={onDone} /> : null;
}

function PaymentLinks({
  answer,
  id: invoiceId,
  invoice,
}: {
  answer: LinksAnswer;
  id: string;
  invoice: LinkInvoice;
}) {
  const { canManage, enabled, links } = answer;
  const now = useActiveOperationReferenceNow(true);
  const frame = useRecordFrame();
  const formRef = useRef<HTMLFormElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const left = leftToAsk(invoice.balanceAmount, links);
  const { made, ...edit } = usePaymentLinkForm({ formRef, invoice, invoiceId, left, triggerRef });
  const { editing } = edit;
  const row = links.find(({ id }) => id === made?.id);
  // The panel is for a link that waits for its payment; after that the row says it all.
  const ready =
    made && (!row || row.status === "active" || row.status === "creating") ? made : null;
  const line = editing ? "" : stateLine(answer, left, now);

  const done = () => {
    edit.forgetMade();
    // "Done" goes with its panel, and New link takes the ref once that is drawn.
    setTimeout(() => {
      if (triggerRef.current) {
        triggerRef.current.focus();
      } else {
        frame?.keepFocus();
      }
    });
  };

  return (
    <RecordSection
      action={
        canManage && enabled && left.canAsk && !editing ? (
          <Button
            className="portal-quiet-btn shrink-0"
            onClick={edit.begin}
            ref={ready ? undefined : triggerRef}
            type="button"
          >
            New link
          </Button>
        ) : null
      }
      help={canManage && (editing || links.length > 0) ? ADDED_BY_ITSELF : undefined}
      title={TITLE}
    >
      <NewLink
        copyRef={triggerRef}
        edit={edit}
        formRef={formRef}
        left={left}
        made={ready}
        onDone={done}
      />
      {line ? <p className="mb-3 text-brand-muted text-sm last:mb-0">{line}</p> : null}
      <LinkList apart={editing} links={links} manage={canManage} now={now} sending={edit.saving} />
    </RecordSection>
  );
}
