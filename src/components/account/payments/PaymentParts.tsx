"use client";

import { readPhoneNumber } from "@convex/lib/phoneNumber";
import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import Link from "next/link";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { signInHrefWithReturn } from "@/lib/auth-return-path";
import { getAuthVariant } from "@/lib/auth-sign-in-targets";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { ProfileInput } from "../AccountUi";
import { savePhoneNumber } from "./paymentRequests";
import {
  amountText,
  dueDateText,
  type InvoiceView,
  nextPage,
  type PaymentNoticeView,
  payHint,
} from "./paymentView";

const NOTICE_ICONS = { attention: CircleAlert, done: CircleCheck, plain: Clock } as const;
const NOTICE_COLORS = {
  attention: "border-[var(--account-gold)] bg-[var(--account-gold-soft)]",
  done: "border-[var(--account-success)] bg-[var(--account-success-soft)]",
  plain: "border-[var(--account-border)] bg-[var(--account-paper)]",
} as const;
const PRIMARY =
  "min-h-12 w-full rounded-full bg-[var(--account-night)] px-6 font-semibold text-sm text-white! tabular-nums hover:bg-[var(--account-ink)] sm:w-auto";
const SECONDARY =
  "account-focus mt-3 inline-flex min-h-11 items-center justify-center rounded-full border border-[var(--account-night)] px-5 font-semibold text-[var(--account-ink)] text-sm transition-colors hover:bg-[var(--account-surface)]";

/**
 * The button that was pressed is gone, and focus with it. Puts it on what came in its place: the
 * field to fill in, or else the news itself, never on a button that a second press would hit.
 */
function useFocusInPlaceOf(ref: RefObject<HTMLElement | null>, news: string) {
  useEffect(() => {
    if (news && document.activeElement === document.body) {
      (ref.current?.querySelector("input") ?? ref.current)?.focus();
    }
  }, [news, ref]);
}

/** Asks for the number the payment page needs, and goes on with the same payment. */
function PhoneForm({ name, onSaved }: { name: string; onSaved: () => void }) {
  const [phone, setPhone] = useState("");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const fail = (words: string) => {
    setProblem(words);
    formRef.current?.querySelector("input")?.focus();
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) {
      return;
    }
    if (readPhoneNumber(phone).kind !== "international") {
      fail("Start with your country code, for example +91 98765 43210.");
      return;
    }
    setProblem("");
    setSaving(true);
    const failure = await savePhoneNumber(name, phone.trim());
    setSaving(false);
    if (failure) {
      fail(failure);
    } else {
      onSaved();
    }
  };
  return (
    <form {...PRIVATE_FORM} className="mt-4 max-w-sm" noValidate onSubmit={submit} ref={formRef}>
      <ProfileInput
        autoComplete="tel"
        disabled={saving}
        label="Phone number"
        name="phoneNumber"
        onChange={setPhone}
        placeholder="+91 98765 43210"
        type="tel"
        value={phone}
      />
      {problem ? (
        <p className="mt-2 text-[#9b3d32]" role="alert">
          {problem}
        </p>
      ) : null}
      <Button className={SECONDARY} loading={saving} surface="account" type="submit">
        {saving ? "Saving…" : "Save and continue"}
      </Button>
    </form>
  );
}

export interface NoticeHandlers {
  checkAgain: () => void;
  /** The customer's name as saved, which goes along when their number is saved. */
  name: string;
  /** Pays the invoice of this notice again, after their number was saved or two minutes passed. */
  payAgain?: () => void;
  returnPath: string;
}

function NoticeAction({
  action,
  checkAgain,
  mayRetry,
  name,
  payAgain,
  returnPath,
}: NoticeHandlers & { action: PaymentNoticeView["action"]; mayRetry: boolean }) {
  switch (action) {
    case "add_phone":
      return payAgain ? <PhoneForm name={name} onSaved={payAgain} /> : null;
    case "check_again":
      return (
        <Button className={SECONDARY} onClick={checkAgain} surface="account" type="button">
          Check again
        </Button>
      );
    case "contact":
      return (
        <Link className={SECONDARY} href="/contact">
          Contact us
        </Link>
      );
    case "sign_in":
      return (
        <Link
          className={SECONDARY}
          href={signInHrefWithReturn(returnPath, getAuthVariant("guest"))}
        >
          Sign in
        </Link>
      );
    case "try_later":
      return payAgain ? (
        <Button
          className={SECONDARY}
          disabled={!mayRetry}
          onClick={payAgain}
          surface="account"
          type="button"
        >
          {mayRetry ? "Try again" : "Try again in two minutes"}
        </Button>
      ) : null;
    case "view_trip":
      return (
        <Link className={SECONDARY} href="/account">
          Back to your trips
        </Link>
      );
    default:
      return null;
  }
}

/**
 * The place where news about a payment appears. It is there from the start, so that a screen reader
 * hears what is put into it.
 */
export function PaymentNotice({
  mayRetry = false,
  notice,
  pressed = false,
  ...handlers
}: NoticeHandlers & {
  mayRetry?: boolean;
  notice: PaymentNoticeView | null;
  /** It answers a press, whose button may be gone now. */
  pressed?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusInPlaceOf(ref, pressed && notice ? notice.title : "");
  const Icon = notice ? NOTICE_ICONS[notice.tone] : null;
  return (
    <div className="outline-none" ref={ref} role="status" tabIndex={-1}>
      {notice && Icon ? (
        <div
          className={`mt-6 flex gap-3 rounded-xl border p-4 text-[var(--account-ink)] text-sm sm:p-5 ${NOTICE_COLORS[notice.tone]}`}
        >
          <Icon aria-hidden className="mt-0.5 shrink-0" size={18} strokeWidth={1.8} />
          <div className="min-w-0">
            <p className="font-semibold">
              {notice.title}
              {notice.amountMinor === undefined ? null : (
                <span className="tabular-nums"> · {amountText(notice.amountMinor)}</span>
              )}
            </p>
            <p className="mt-1 leading-6">{notice.message}</p>
            <NoticeAction action={notice.action} mayRetry={mayRetry} {...handlers} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Pay, with the amount the payment page will ask for. */
export function PayAction({
  busy,
  disabled,
  invoice,
  onPay,
}: {
  busy: boolean;
  /** Another invoice's page is being opened. */
  disabled: boolean;
  invoice: InvoiceView;
  onPay: (amountMinor: number) => void;
}) {
  const { amountMinor } = nextPage(invoice);
  return (
    <div className="mt-6">
      <Button
        className={PRIMARY}
        disabled={disabled}
        loading={busy}
        onClick={() => onPay(amountMinor)}
        surface="account"
        type="button"
      >
        {busy ? "Opening the payment page…" : `Pay ${amountText(amountMinor)}`}
      </Button>
      <p className="mt-3 max-w-md text-[var(--account-muted)] text-sm leading-6">
        {payHint(invoice)}
      </p>
    </div>
  );
}

/** The payment page asks for another amount than the button said. Going on asks the server again. */
export function ChangedAmount({
  amountMinor,
  disabled,
  onContinue,
}: {
  amountMinor: number;
  /** Another invoice's page is being opened. */
  disabled: boolean;
  onContinue: () => void;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  useFocusInPlaceOf(ref, String(amountMinor));
  return (
    <div className="mt-6">
      <p
        className="text-[var(--account-ink)] text-sm leading-6 outline-none"
        ref={ref}
        role="alert"
        tabIndex={-1}
      >
        The amount changed while you were here. The payment page asks for {amountText(amountMinor)}.
      </p>
      <Button
        className={`mt-3 ${PRIMARY}`}
        disabled={disabled}
        onClick={onContinue}
        surface="account"
        type="button"
      >
        Continue to pay {amountText(amountMinor)}
      </Button>
    </div>
  );
}

export function InvoiceFacts({ invoice }: { invoice: InvoiceView }) {
  const facts = [
    ["Total", amountText(invoice.totalMinor)],
    ["Received", amountText(invoice.receivedMinor)],
    ["Due date", dueDateText(invoice)],
  ] as const;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
      {facts.map(([label, value]) => (
        <div className="min-w-0" key={label}>
          <dt className="text-[var(--account-muted)] text-xs">{label}</dt>
          <dd className="mt-1 break-words text-[var(--account-ink)] tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
