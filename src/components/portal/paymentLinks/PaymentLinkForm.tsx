// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { RefObject } from "react";
import { MultiStateButton } from "@/components/motion-ui/multi-state-button";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input, Select } from "@/components/portal/PortalModalForm";
import { UnsavedChangesProvider } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import {
  amountInField,
  type LeftToAsk,
  type PaymentLinkDraft,
  paiseText,
  readAmount,
  TICKED,
} from "@/lib/portal/paymentLinkPresentation";
import type { PaymentLinkFormState } from "./usePaymentLinkForm";

const OPEN_FOR = [
  { label: "1 day", value: "1" },
  { label: "3 days", value: "3" },
  { label: "7 days", value: "7" },
  { label: "14 days", value: "14" },
  { label: "30 days", value: "30" },
];

function balanceHelp({ balanceMinor, leftMinor, notice, openMinor }: LeftToAsk) {
  if (notice) {
    return notice.text;
  }
  return openMinor > 0
    ? `Up to ${paiseText(leftMinor)}: the balance is ${paiseText(balanceMinor)}, and open links already ask for ${paiseText(openMinor)}.`
    : `The invoice balance is ${paiseText(balanceMinor)}.`;
}

type TextField = Exclude<
  keyof PaymentLinkDraft,
  "amount" | "expiresInDays" | "sendEmail" | "sendSms"
>;

export function PaymentLinkForm({
  edit,
  formRef,
  left,
}: {
  edit: Omit<PaymentLinkFormState, "made">;
  formRef: RefObject<HTMLFormElement | null>;
  left: LeftToAsk;
}) {
  const { draft, saving, set, unsure } = edit;
  const text = (name: TextField) => ({
    autoComplete: "off",
    formField: name,
    id: undefined,
    onChange: set,
    placeholder: undefined,
    value: draft[name],
  });
  const tick = (name: "sendEmail" | "sendSms") => ({
    checked: draft[name] === TICKED,
    className: "portal-form-option mt-1",
    disabled: saving,
    onCheckedChange: (on: boolean) => set(name, on ? TICKED : ""),
  });
  const regroup = () => {
    const minor = readAmount(draft.amount);
    if (minor !== null) {
      set("amount", amountInField(minor));
    }
  };
  const sends = draft.sendEmail === TICKED || draft.sendSms === TICKED;
  return (
    <PortalForm
      aria-busy={saving || undefined}
      aria-label="New payment link"
      autoComplete="off"
      data-record-editing=""
      onSubmit={edit.submit}
      problems={edit.problems}
      ref={formRef}
      saving="heldInside"
    >
      {edit.error ? (
        <p
          className="portal-form-alert mb-4 outline-none"
          data-record-error=""
          role="alert"
          tabIndex={-1}
        >
          {edit.error}
        </p>
      ) : null}
      <UnsavedChangesProvider report={edit.report}>
        <SavingFields
          className="grid min-w-0 items-start gap-4 min-[26rem]:grid-cols-2"
          saving={saving}
        >
          <Input
            autoComplete="off"
            formField="amount"
            help={unsure ? "" : balanceHelp(left)}
            id={undefined}
            inputMode="decimal"
            label="Amount (INR)"
            onBlur={regroup}
            onChange={set}
            placeholder={undefined}
            required
            value={draft.amount}
          />
          <Select
            formField="expiresInDays"
            label="Link stays open for"
            onChange={set}
            options={OPEN_FOR}
            value={draft.expiresInDays}
          />
          <div className="min-w-0 min-[26rem]:col-span-2">
            <Input {...text("customerName")} label="Customer name" required />
          </div>
          <div className="min-w-0">
            <Input
              {...text("customerPhone")}
              help="10 digits, or with the country code."
              label="Mobile number"
              required
              type="tel"
            />
            <Checkbox {...tick("sendSms")}>Text the link</Checkbox>
          </div>
          <div className="min-w-0">
            <Input
              {...text("customerEmail")}
              help="Needed only to email the link."
              inputMode="email"
              label="Email"
            />
            <Checkbox {...tick("sendEmail")}>Email the link</Checkbox>
          </div>
          <div className="min-w-0 min-[26rem]:col-span-2">
            <Input
              {...text("purpose")}
              help="The customer sees this."
              label="What the payment is for"
              required
            />
          </div>
        </SavingFields>
      </UnsavedChangesProvider>
      <p className="mt-4 text-[length:var(--portal-meta-size)] text-brand-muted">
        {sends
          ? "Cashfree sends the link as soon as it is made."
          : "Nothing is sent. Copy the link and send it yourself."}
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button
          className="portal-quiet-btn mr-0"
          disabled={saving}
          onClick={edit.cancel}
          type="button"
        >
          Cancel
        </Button>
        <MultiStateButton
          className="portal-small-btn"
          idleIcon={null}
          savingLabel="Creating…"
          state={saving ? "saving" : "idle"}
          type="submit"
        >
          {sends ? "Create and send link" : "Create link"}
        </MultiStateButton>
      </div>
    </PortalForm>
  );
}
