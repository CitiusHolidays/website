// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { type RefObject, useRef, useState } from "react";
import { RecordRows } from "@/components/portal/record/RecordParts";
import { RecordSection } from "@/components/portal/record/RecordSection";
import { useRecordFrame } from "@/components/portal/record/recordDrawerContext";
import type { PortalInvoiceListRow } from "@/components/portal/workspace/portalViewTypes";
import { useActiveOperationReferenceNow } from "@/components/portal/workspace/usePortalReferenceClock";
import { Button } from "@/components/ui/application-button";
import type { PaymentLinkFinding } from "@/lib/paymentLinks/contracts";
import {
  type InvoiceSums,
  invoiceSums,
  type LeftToAsk,
  leftToAsk,
  linkStage,
} from "@/lib/portal/paymentLinkPresentation";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PaymentLinkForm } from "./PaymentLinkForm";
import { PaymentLinkMade } from "./PaymentLinkMade";
import { type PaymentLink, PaymentLinkRow } from "./PaymentLinkRow";
import { type MadeLink, type PaymentLinkFormState, usePaymentLinkForm } from "./usePaymentLinkForm";

type LinkInvoice = Pick<
  PortalInvoiceListRow,
  "balanceAmount" | "clientName" | "invoiceNumber" | "receivedAmount"
>;

interface LinksAnswer {
  canManage: boolean;
  enabled: boolean;
  links: PaymentLink[];
}

const TITLE = "Payment links";
const RUPEES_ADDED = "Payments in rupees are added to this invoice automatically.";
const SWITCHED_OFF =
  "New links are switched off. An Admin can turn on “Cashfree payment links” in Settings, under Live feature controls.";

interface Line {
  /** Drawn amber: a person has to act now. */
  act: boolean;
  text: string;
}

/** Why there is no New link button, or what the button is for. Null when the links say enough. */
function stateLine({ canManage, enabled, links }: LinksAnswer, { notice }: LeftToAsk): Line | null {
  const none = links.length === 0;
  if (!canManage) {
    return none ? { act: false, text: "No payment links yet." } : null;
  }
  // The customer can still pay an open link with new links off, and staff can still cancel it.
  if (!enabled && notice?.kind !== "overpay") {
    return { act: false, text: SWITCHED_OFF };
  }
  if (notice) {
    return { act: notice.kind !== "quiet", text: notice.text };
  }
  return none
    ? {
        act: false,
        text: "No payment links yet. Make one to ask the customer for all or part of the balance.",
      }
    : null;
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
  onFinding,
  sending,
  sums,
}: {
  /** Sets the list off from the form above it. */
  apart: boolean;
  links: readonly PaymentLink[];
  manage: boolean;
  now: number;
  onFinding: (id: string, finding: PaymentLinkFinding | null) => void;
  /** A new link's request is on its way: it is the newest one here. */
  sending: boolean;
  sums: InvoiceSums;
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
            onFinding={(finding) => onFinding(link.id, finding)}
            sums={sums}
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
  const [findings, setFindings] = useState<Record<string, PaymentLinkFinding | null>>({});
  const left = leftToAsk(
    invoice.balanceAmount,
    links.map((link) => ({ ...link, finding: findings[link.id] })),
    now
  );
  const { made, ...edit } = usePaymentLinkForm({ formRef, invoice, invoiceId, left, triggerRef });
  const { editing } = edit;
  const row = links.find(({ id }) => id === made?.id);
  // The panel is for a link that waits for its payment; after that the row says it all.
  const ready =
    made && (!row || ["active", "creating"].includes(linkStage(row, now))) ? made : null;
  const line = editing ? null : stateLine(answer, left);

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
        canManage && enabled && !left.notice && !editing ? (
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
      help={canManage && (editing || links.length > 0) ? RUPEES_ADDED : undefined}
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
      {line ? (
        <p
          className={`mb-3 text-sm last:mb-0 ${line.act ? "text-portal-attention" : "text-brand-muted"}`}
        >
          {line.text}
        </p>
      ) : null}
      <LinkList
        apart={editing}
        links={links}
        manage={canManage}
        now={now}
        onFinding={(linkId, finding) => setFindings((all) => ({ ...all, [linkId]: finding }))}
        sending={edit.saving}
        sums={invoiceSums(invoice, links)}
      />
    </RecordSection>
  );
}
