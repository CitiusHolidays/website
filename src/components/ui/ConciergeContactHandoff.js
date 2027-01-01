"use client";

import { AnimatePresence, m, useIsPresent, useReducedMotion } from "motion/react";
import { useId, useRef, useState } from "react";
import { tripFromTalk } from "@/lib/concierge/tripFromTalk";
import { submissionIdentity } from "@/lib/contact/submissionIdentity";
import { PRIVATE_FORM } from "@/lib/privateForm";
import {
  describeSacredBharatIntentContext,
  normalizeSacredBharatIntentContext,
} from "@/lib/sacredBharat/inboundIntent";
import { formatContactSubmissionError, readJsonError } from "@/lib/userFacingErrors";
import { isRuntimeString, propertiesWhen } from "../../lib/runtimeValues";
import { ChevronDownIcon, PhoneCallIcon, useAnimatedIconTrigger } from "./AnimatedLucideIcons";
import TurnstileWidget from "./TurnstileWidget";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

const CONCIERGE_HANDOFF_EASE = [0.22, 1, 0.36, 1];

// The Concierge panel restyles the shared handoff fields from its container, so the Sacred Bharat
// surface keeps its own field treatment.
// Its gaps are tight because the whole form, with the security box and the button, has to fit in the
// window of a phone.
const CONCIERGE_FIELD_CLASSES =
  "[&_form]:mt-1 [&_form]:px-2 [&_form]:pb-0 [&_form_.grid]:gap-y-0.5 [&_form_label>input:not([type=checkbox])]:mt-0 [&_form>p:first-child]:leading-4 [&_form>p:first-child>span]:mt-0 [&_label]:text-public-ink [&_input:not([type=checkbox])]:rounded-xl [&_input:not([type=checkbox])]:border-0 [&_input:not([type=checkbox])]:bg-public-surface [&_input:not([type=checkbox])]:shadow-[0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_12%,transparent)] [&_input:not([type=checkbox])]:focus-visible:shadow-[0_0_0_2px_color-mix(in_oklch,var(--color-public-blue)_55%,transparent)] [&_input:not([type=checkbox])]:focus-visible:outline-none [&_input[type=checkbox]]:accent-public-blue";

// The open form is as high as the window lets it be, and what is left goes into its gaps: three quarters
// between one row of fields and the next, the rest above and below the first lines, the consent and the
// button. With nothing left it scrolls. The security box has its room from the start, so the button is
// already where it will be when the box appears.
const CONCIERGE_ROOM_CLASSES =
  "flex flex-col [&>button]:shrink-0 [&>button]:self-start [&>[data-concierge-handoff-form]]:flex [&>[data-concierge-handoff-form]]:shrink-0 [&>[data-concierge-handoff-form]]:grow [&>[data-concierge-handoff-form]]:flex-col [&_form]:flex [&_form]:grow [&_form]:flex-col [&_form]:gap-1 [&_form]:space-y-0 [&_form>p:first-child]:my-auto [&_form>.grid]:grow-[0.75] [&_form>.grid]:content-between [&_form>label]:mt-auto [&_form>button]:mt-auto [&_form>button]:shrink-0 [&_form>fieldset]:min-h-[65px]";

export const CONCIERGE_HANDOFF_LAYOUT_SPRING = {
  damping: 33.161_255_787_892_26,
  stiffness: 304.617_419_786_708_64,
  type: "spring",
};

export function conciergeHandoffDisclosureMotion(shouldReduceMotion) {
  if (shouldReduceMotion) {
    return {
      animate: { opacity: 1, transform: "none" },
      exit: { opacity: 0, transform: "none" },
      initial: { opacity: 0, transform: "none" },
      transition: { duration: 0.18, ease: "linear" },
    };
  }
  return {
    animate: { opacity: 1, transform: "translateY(0)" },
    exit: { opacity: 0, transform: "translateY(-4px)" },
    initial: { opacity: 0, transform: "translateY(-4px)" },
    transition: { duration: 0.18, ease: CONCIERGE_HANDOFF_EASE },
  };
}

function HandoffFormPresence({ children, motion }) {
  const isPresent = useIsPresent();
  return (
    <m.div
      animate={motion.animate}
      aria-hidden={isPresent ? undefined : true}
      data-concierge-handoff-form=""
      exit={motion.exit}
      inert={isPresent ? undefined : true}
      initial={motion.initial}
      transition={motion.transition}
    >
      {children}
    </m.div>
  );
}

export function buildInboundHandoffPayload(
  form,
  formLoadedAt,
  turnstileToken,
  { sacredBharatContext, source }
) {
  const payload = {
    clientName: form.clientName.trim(),
    consent: form.consent === true,
    formLoadedAt,
    source,
  };
  const optional = {
    contactEmail: form.contactEmail.trim().toLowerCase(),
    contactMobile: form.contactMobile.trim(),
    destination: form.destination.trim(),
    travelStartDate: form.travelStartDate,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value) {
      payload[key] = value;
    }
  }
  const paxCount = Number(form.paxCount);
  if (Number.isInteger(paxCount) && paxCount > 0) {
    payload.paxCount = paxCount;
  }
  if (turnstileToken) {
    payload.turnstileToken = turnstileToken;
  }
  if (source === "Sacred Bharat") {
    const context = normalizeSacredBharatIntentContext(sacredBharatContext);
    if (context) {
      payload.sacredBharatContext = context;
    }
  }
  return payload;
}

export function buildConciergeHandoffPayload(form, formLoadedAt, turnstileToken) {
  return buildInboundHandoffPayload(form, formLoadedAt, turnstileToken, {
    source: "Citius Concierge",
  });
}

export function buildSacredBharatHandoffPayload(
  form,
  formLoadedAt,
  turnstileToken,
  sacredBharatContext
) {
  return buildInboundHandoffPayload(form, formLoadedAt, turnstileToken, {
    sacredBharatContext,
    source: "Sacred Bharat",
  });
}

/** The trip fields stay null until someone types in them, so only an untouched field is filled in. */
function initialForm() {
  return {
    clientName: "",
    consent: false,
    contactEmail: "",
    contactMobile: "",
    destination: null,
    paxCount: null,
    travelStartDate: null,
  };
}

const NOTHING_SAID = Object.freeze({ destination: "", paxCount: "", travelStartDate: "" });

/** A calendar date where the visitor is, as "2027-02-09". */
function localToday() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function validateHandoffForm(form) {
  const errors = {};
  if (!form.clientName.trim()) {
    errors.clientName = "Name is required.";
  }
  if (!(form.contactEmail.trim() || form.contactMobile.trim())) {
    errors.contact = "Add an email or mobile number.";
  }
  if (!form.consent) {
    errors.consent = "Confirm that Citius may contact you.";
  }
  return errors;
}

function sacredSubmissionStorageKey(context) {
  if (context?.entryPoint === "journey_planner") {
    return `citius:sacred-intent:v1:journey-planner:${context.templeId}`;
  }
  return `citius:sacred-intent:v1:trail:${context?.trailSlug ?? "unknown"}`;
}

async function sacredSubmissionFingerprint(payload) {
  const {
    formLoadedAt: _formLoadedAt,
    turnstileToken: _turnstileToken,
    ...boundedPayload
  } = payload;
  if (!crypto.subtle) {
    return null;
  }
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(boundedPayload))
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function replaySafeSacredSubmissionKey(context, payload) {
  const storageKey = sacredSubmissionStorageKey(context);
  const fingerprint = await sacredSubmissionFingerprint(payload);
  if (!fingerprint) {
    return crypto.randomUUID();
  }
  try {
    const existing = JSON.parse(window.sessionStorage.getItem(storageKey) || "null");
    if (existing?.fingerprint === fingerprint && isRuntimeString(existing.key)) {
      return existing.key;
    }
    const key = crypto.randomUUID();
    window.sessionStorage.setItem(storageKey, JSON.stringify({ fingerprint, key }));
    return key;
  } catch {
    return crypto.randomUUID();
  }
}

function clearSacredSubmissionKey(context, key) {
  const storageKey = sacredSubmissionStorageKey(context);
  try {
    const existing = JSON.parse(window.sessionStorage.getItem(storageKey) || "null");
    if (existing?.key === key) {
      window.sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Storage can be unavailable in hardened browsers; server dedupe still covers in-page retry.
  }
}

async function sendInboundHandoff(payload, submissionKey) {
  try {
    const response = await fetch("/api/inbound-intents", {
      body: JSON.stringify(payload),
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": submissionKey,
      },
      method: "POST",
    });
    if (!response.ok) {
      return {
        message: formatContactSubmissionError({
          message: await readJsonError(response),
          status: response.status,
        }),
        ok: false,
      };
    }
    return { ok: true };
  } catch {
    return { message: formatContactSubmissionError(), ok: false };
  }
}

const FILLED_IN = "Trip filled in from your chat. Change anything.";

function handoffPrivacyCopy(isSacredBharat, contextDescription) {
  if (!isSacredBharat) {
    return "Citius receives only the fields below. Your Concierge conversation is not attached.";
  }
  return `Citius receives only the fields below and ${contextDescription?.label ?? "this Sacred Bharat selection"}. Your visits, points, and AI journey text are not attached.`;
}

function HandoffNameField({ error, updateField, value }) {
  return (
    <label className="col-span-2 text-brand-dark text-xs">
      Name
      <input
        aria-describedby={error ? "concierge-name-error" : undefined}
        aria-invalid={error ? "true" : "false"}
        autoComplete="name"
        className="mt-1 min-h-10 w-full rounded-lg border border-brand-border px-3 text-sm"
        maxLength={160}
        name="clientName"
        onChange={updateField}
        required
        value={value}
      />
      {error ? (
        <span className="mt-1 block text-red-700" id="concierge-name-error">
          {error}
        </span>
      ) : null}
    </label>
  );
}

function HandoffContactMethodFields({ error, form, updateField }) {
  const describedBy = error ? "concierge-contact-error" : undefined;
  const invalid = error ? "true" : "false";
  return (
    <>
      <label className="text-brand-dark text-xs">
        Email
        <input
          aria-describedby={describedBy}
          aria-invalid={invalid}
          autoComplete="email"
          className="mt-1 min-h-10 w-full rounded-lg border border-brand-border px-3 text-sm"
          maxLength={254}
          name="contactEmail"
          onChange={updateField}
          type="email"
          value={form.contactEmail}
        />
      </label>
      <label className="text-brand-dark text-xs">
        Mobile
        <input
          aria-describedby={describedBy}
          aria-invalid={invalid}
          autoComplete="tel"
          className="mt-1 min-h-10 w-full rounded-lg border border-brand-border px-3 text-sm"
          maxLength={50}
          name="contactMobile"
          onChange={updateField}
          type="tel"
          value={form.contactMobile}
        />
      </label>
      {error ? (
        <p className="col-span-2 text-red-700 text-xs" id="concierge-contact-error">
          {error}
        </p>
      ) : null}
    </>
  );
}

function HandoffTripFields({ form, updateField }) {
  return (
    <>
      <label className="text-brand-dark text-xs">
        Destination
        <input
          autoComplete="off"
          className="mt-1 min-h-10 w-full rounded-lg border border-brand-border px-3 text-sm"
          maxLength={240}
          name="destination"
          onChange={updateField}
          value={form.destination}
        />
      </label>
      <label className="text-brand-dark text-xs">
        Travellers
        <input
          className="mt-1 min-h-10 w-full rounded-lg border border-brand-border px-3 text-sm"
          max={1000}
          min={1}
          name="paxCount"
          onChange={updateField}
          type="number"
          value={form.paxCount}
        />
      </label>
      <label className="col-span-2 text-brand-dark text-xs">
        Preferred travel date
        <input
          className="mt-1 min-h-10 w-full rounded-lg border border-brand-border px-3 text-sm"
          name="travelStartDate"
          onChange={updateField}
          type="date"
          value={form.travelStartDate}
        />
      </label>
    </>
  );
}

function HandoffConsentField({ checked, error, updateField }) {
  return (
    <>
      <label className="flex gap-2 text-brand-muted text-xs leading-5">
        <input
          aria-describedby={error ? "concierge-consent-error" : undefined}
          aria-invalid={error ? "true" : "false"}
          checked={checked}
          className="mt-1 size-4 shrink-0"
          name="consent"
          onChange={updateField}
          type="checkbox"
        />
        I agree that Citius Holidays may contact me about this travel request.
      </label>
      {error ? (
        <p className="text-red-700 text-xs" id="concierge-consent-error">
          {error}
        </p>
      ) : null}
    </>
  );
}

function HandoffFormStatus({ status }) {
  return (
    <p
      aria-live="polite"
      className={`${
        status.state === "error" ? "text-red-700" : "text-brand-muted"
      } text-xs ${status.message ? "" : "sr-only"}`}
      role="status"
    >
      {status.message}
    </p>
  );
}

function InboundHandoffForm({
  clearTurnstileToken,
  contextDescription,
  fieldErrors,
  form,
  formRef,
  formRegionId,
  isFilledIn,
  isSacredBharat,
  status,
  submit,
  turnstileGeneration,
  updateField,
  verifyTurnstileToken,
}) {
  return (
    <form
      {...PRIVATE_FORM}
      aria-busy={status.state === "sending"}
      className="mt-3 space-y-3"
      id={formRegionId}
      noValidate
      onSubmit={submit}
      ref={formRef}
    >
      <p className="text-brand-muted text-xs leading-5">
        {handoffPrivacyCopy(isSacredBharat, contextDescription)}
        {isFilledIn ? (
          <span aria-hidden="true" className="mt-1 block text-public-ink">
            {FILLED_IN}
          </span>
        ) : null}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <HandoffNameField
          error={fieldErrors.clientName}
          updateField={updateField}
          value={form.clientName}
        />
        <HandoffContactMethodFields
          error={fieldErrors.contact}
          form={form}
          updateField={updateField}
        />
        <HandoffTripFields form={form} updateField={updateField} />
      </div>
      <HandoffConsentField
        checked={form.consent}
        error={fieldErrors.consent}
        updateField={updateField}
      />
      {TURNSTILE_SITE_KEY ? (
        <TurnstileWidget
          key={turnstileGeneration}
          onError={clearTurnstileToken}
          onExpire={clearTurnstileToken}
          onVerify={verifyTurnstileToken}
          siteKey={TURNSTILE_SITE_KEY}
        />
      ) : null}
      <HandoffFormStatus status={status} />
      <button
        className={
          isSacredBharat
            ? "min-h-11 w-full rounded-xl bg-citius-blue px-4 font-medium text-sm text-white disabled:opacity-60"
            : "min-h-11 w-full rounded-full bg-public-blue px-4 font-semibold text-sm text-white transition-colors duration-150 ease-out fine-hover:hover:bg-public-night focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2 disabled:opacity-60"
        }
        disabled={status.state === "sending"}
        type="submit"
      >
        {isSacredBharat ? "Send planning request" : "Send contact request"}
      </button>
    </form>
  );
}

/**
 * What the visitor said of their trip in the talk, for the fields they have not touched. `readTalk` is
 * asked each time the form opens. Clearing the conversation also takes back what came from it.
 */
function useTripFromTalk(hasTalk, readTalk) {
  const [heard, setHeard] = useState(NOTHING_SAID);
  const [wasFilledIn, setWasFilledIn] = useState(false);
  const forget = () => {
    setHeard(NOTHING_SAID);
    setWasFilledIn(false);
  };
  // Forgotten for good: the next message must not bring the old trip back.
  if (!hasTalk && heard !== NOTHING_SAID) {
    forget();
  }
  const said = hasTalk ? heard : NOTHING_SAID;
  return {
    fillIn: (typed, defaultDestination) => ({
      ...typed,
      destination: typed.destination ?? (said.destination || defaultDestination),
      paxCount: typed.paxCount ?? said.paxCount,
      travelStartDate: typed.travelStartDate ?? said.travelStartDate,
    }),
    forget,
    isFilledIn: hasTalk && wasFilledIn,
    listen: (typed) => {
      const trip = readTalk?.() ?? NOTHING_SAID;
      setHeard(trip);
      setWasFilledIn(Object.keys(trip).some((name) => trip[name] && typed[name] === null));
    },
  };
}

/**
 * The talk with the contact form under it. Open, the form lies over the talk, which is held still. Its
 * own place stays as high as the closed button: the talk keeps its size, so it is where it was when the
 * form closes, and an answer that arrives moves nothing.
 */
function OverTheTalk({ children, isOpen, talk }) {
  return (
    <div className="peer relative flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col" inert={isOpen}>
        {talk}
      </div>
      <div className="h-[2.625rem] shrink-0">{children}</div>
    </div>
  );
}

function InboundContactHandoff({
  destination,
  hasTalk = false,
  readTalk,
  sacredBharatContext,
  source,
  successMessage,
  talk,
  triggerLabel,
}) {
  const contextDescription = describeSacredBharatIntentContext(sacredBharatContext);
  const isSacredBharat = source === "Sacred Bharat";
  const defaultDestination = destination ?? contextDescription?.destination ?? "";
  const [expanded, setExpanded] = useState(false);
  // From opening until the form has faded out, it lies over the talk.
  const [isOverTalk, setIsOverTalk] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [typed, setTyped] = useState(initialForm);
  const { fillIn, forget, isFilledIn, listen } = useTripFromTalk(hasTalk, readTalk);
  const form = fillIn(typed, defaultDestination);
  const [status, setStatus] = useState({ message: "", state: "idle" });
  const [turnstileGeneration, setTurnstileGeneration] = useState(0);
  const shouldReduceMotion = !!useReducedMotion();
  const formRegionId = useId();
  const formLoadedAt = useRef(0);
  const formRef = useRef(null);
  const chevronIconRef = useRef(null);
  const phoneIconRef = useRef(null);
  const triggerIconMotion = useAnimatedIconTrigger(phoneIconRef, chevronIconRef);
  const sending = useRef(false);
  const submission = useRef(null);
  const turnstileToken = useRef("");
  const disclosureMotion = conciergeHandoffDisclosureMotion(shouldReduceMotion);

  const toggleExpanded = () => {
    const nextExpanded = !expanded;
    if (nextExpanded) {
      formLoadedAt.current = Date.now();
      listen(typed);
      setIsOverTalk(!isSacredBharat);
    }
    setExpanded(nextExpanded);
  };
  const stopCoveringTalk = () => setIsOverTalk(false);
  const updateField = (event) => {
    const { checked, name, type, value } = event.target;
    setTyped((current) => ({ ...current, [name]: type === "checkbox" ? checked : value }));
    setFieldErrors((current) => ({
      ...current,
      ...propertiesWhen(name === "contactEmail" || name === "contactMobile", () => ({
        contact: undefined,
      })),
      [name]: undefined,
    }));
  };
  const focusFirstError = (errors) => {
    const firstName = ["clientName", "contactEmail", "contactMobile", "consent"].find(
      (name) => errors[name] || (name === "contactEmail" && errors.contact)
    );
    if (firstName) {
      requestAnimationFrame(() => formRef.current?.elements.namedItem(firstName)?.focus());
    }
  };
  const submit = async (event) => {
    event.preventDefault();
    if (sending.current) {
      return;
    }
    const errors = validateHandoffForm(form);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setStatus({ message: "Please correct the highlighted fields.", state: "error" });
      focusFirstError(errors);
      return;
    }
    if (TURNSTILE_SITE_KEY && !turnstileToken.current) {
      setStatus({ message: "Complete the security check before sending.", state: "error" });
      return;
    }
    sending.current = true;
    setFieldErrors({});
    setStatus({ message: "Sending your request…", state: "sending" });
    const payload = buildInboundHandoffPayload(form, formLoadedAt.current, turnstileToken.current, {
      sacredBharatContext,
      source,
    });
    // Cloudflare accepts a token once, so every send uses it up, a failed one too.
    turnstileToken.current = "";
    let activeSubmissionKey;
    if (isSacredBharat) {
      activeSubmissionKey = await replaySafeSacredSubmissionKey(sacredBharatContext, payload);
    } else {
      const identity = submissionIdentity(submission.current, payload);
      submission.current = identity;
      activeSubmissionKey = identity.key;
    }
    return sendInboundHandoff(payload, activeSubmissionKey)
      .then((result) => {
        if (!result.ok) {
          setStatus({ message: result.message, state: "error" });
          return;
        }
        setTyped(initialForm());
        forget();
        formLoadedAt.current = Date.now();
        if (isSacredBharat) {
          clearSacredSubmissionKey(sacredBharatContext, activeSubmissionKey);
        } else {
          submission.current = null;
        }
        setStatus({
          message: successMessage,
          state: "success",
        });
      })
      .catch(() => {
        setStatus({
          message: formatContactSubmissionError(),
          state: "error",
        });
      })
      .finally(() => {
        setTurnstileGeneration((current) => current + 1);
        sending.current = false;
      });
  };

  const clearTurnstileToken = () => {
    turnstileToken.current = "";
  };
  const verifyTurnstileToken = (token) => {
    turnstileToken.current = token;
  };

  const handoff = (
    <m.div
      className={
        isSacredBharat
          ? "shrink-0 rounded-[1.75rem] bg-white p-1.5 shadow-[0_0_0_1px_rgb(15_23_42_/_0.1)] [&_form]:px-3 [&_form]:pb-3 [&_input:not([type=checkbox])]:min-h-11 [&_input:not([type=checkbox])]:text-base"
          : `${CONCIERGE_FIELD_CLASSES} px-3 pt-1 pb-0.5 sm:px-4 ${
              isOverTalk
                ? `${CONCIERGE_ROOM_CLASSES} absolute inset-0 z-[1] overflow-y-auto overscroll-contain bg-public-paper`
                : ""
            }`
      }
      layout={shouldReduceMotion ? false : "position"}
      transition={CONCIERGE_HANDOFF_LAYOUT_SPRING}
    >
      {isSacredBharat ? (
        <button
          aria-controls={formRegionId}
          aria-expanded={expanded}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-full bg-public-night px-5 text-left font-semibold text-[0.9375rem] text-white transition-transform duration-150 fine-hover:hover:bg-[#1c2547] active:scale-[0.99]"
          onClick={toggleExpanded}
          type="button"
          {...triggerIconMotion}
        >
          <span className="inline-flex items-center gap-2">
            <PhoneCallIcon aria-hidden="true" ref={phoneIconRef} size={16} /> {triggerLabel}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={`transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
            ref={chevronIconRef}
            size={16}
          />
        </button>
      ) : (
        <button
          aria-controls={formRegionId}
          aria-expanded={expanded}
          className="inline-flex min-h-9 items-center gap-2 rounded-full px-2.5 font-medium text-public-muted text-xs transition-colors duration-150 ease-out fine-hover:hover:bg-public-ink/5 fine-hover:hover:text-public-ink focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2 aria-expanded:text-public-ink"
          onClick={toggleExpanded}
          type="button"
          {...triggerIconMotion}
        >
          <PhoneCallIcon
            aria-hidden="true"
            className="text-public-muted"
            ref={phoneIconRef}
            size={14}
          />
          {triggerLabel}
          <ChevronDownIcon
            aria-hidden="true"
            className={`text-public-muted transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
            ref={chevronIconRef}
            size={14}
          />
        </button>
      )}
      {/* Always there and empty until the form opens, which is when a screen reader says a change. */}
      <p aria-live="polite" className="sr-only">
        {expanded && isFilledIn ? FILLED_IN : ""}
      </p>
      <AnimatePresence initial={false} onExitComplete={stopCoveringTalk}>
        {expanded ? (
          <HandoffFormPresence key="contact-form" motion={disclosureMotion}>
            <InboundHandoffForm
              clearTurnstileToken={clearTurnstileToken}
              contextDescription={contextDescription}
              fieldErrors={fieldErrors}
              form={form}
              formRef={formRef}
              formRegionId={formRegionId}
              isFilledIn={isFilledIn}
              isSacredBharat={isSacredBharat}
              status={status}
              submit={submit}
              turnstileGeneration={turnstileGeneration}
              updateField={updateField}
              verifyTurnstileToken={verifyTurnstileToken}
            />
          </HandoffFormPresence>
        ) : null}
      </AnimatePresence>
    </m.div>
  );
  return isSacredBharat ? (
    handoff
  ) : (
    <OverTheTalk isOpen={expanded} talk={talk}>
      {handoff}
    </OverTheTalk>
  );
}

const NO_TALK = Object.freeze([]);

/**
 * Stands under the talk, its `children`. Nothing of the talk is sent: the visitor's own words only fill
 * in the fields, in this browser.
 */
export function ConciergeContactHandoff({ children, messages = NO_TALK }) {
  return (
    <InboundContactHandoff
      hasTalk={messages.length > 0}
      readTalk={() => tripFromTalk(messages, localToday())}
      source="Citius Concierge"
      successMessage="Request received. A Citius travel specialist will contact you."
      talk={children}
      triggerLabel="Ask Citius to contact me"
    />
  );
}

/**
 * `destination` names more than the context can, such as every stop on a trip list.
 *
 * @param {{
 *   context: { entryPoint: string; templeId?: string; trailSlug?: string };
 *   destination?: string;
 *   triggerLabel?: string;
 * }} props
 */
export function SacredBharatContactHandoff({
  context,
  destination,
  triggerLabel = "Plan with Citius",
}) {
  const normalizedContext = normalizeSacredBharatIntentContext(context);
  if (!normalizedContext) {
    return null;
  }
  return (
    <InboundContactHandoff
      destination={destination}
      sacredBharatContext={normalizedContext}
      source="Sacred Bharat"
      successMessage="Planning request received. A Citius travel specialist will contact you."
      triggerLabel={triggerLabel}
    />
  );
}
