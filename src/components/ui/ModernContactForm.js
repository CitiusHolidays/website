"use client";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Mail,
  MessageSquare,
  Phone,
  User,
} from "lucide-react";
import { createContext, use, useEffect, useEffectEvent, useReducer, useRef } from "react";
import { isPhoneNumber, PHONE_NUMBER_MESSAGE } from "@/lib/contact/phoneNumber";
import { submissionIdentity } from "@/lib/contact/submissionIdentity";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { getContactIntentPrefill } from "@/lib/public/contactIntent";
import { useEarlyInput, useFieldsOnBack } from "@/lib/useEarlyInput";
import { formatContactSubmissionError, readJsonError } from "@/lib/userFacingErrors";
import AnimatedSubmitButton from "./AnimatedSubmitButton";
import { EarlyPress } from "./EarlyPress";
import TurnstileWidget from "./TurnstileWidget";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
const EMPTY_FORM_VALUES = {
  company: "",
  consent: false,
  destination: "",
  email: "",
  message: "",
  name: "",
  phone: "",
  subject: "",
};

const EMAIL_PATTERN = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

const INPUT_FIELDS = [
  {
    autoComplete: "name",
    icon: User,
    label: "Full Name",
    name: "name",
    required: "Full name is required.",
    type: "text",
  },
  {
    autoComplete: "email",
    icon: Mail,
    label: "Email Address",
    name: "email",
    pattern: {
      accepts: (value) => EMAIL_PATTERN.test(value),
      message: "Invalid email address",
    },
    required: "A valid email is required.",
    type: "email",
  },
  {
    autoComplete: "tel",
    icon: Phone,
    label: "Phone Number",
    name: "phone",
    pattern: {
      accepts: isPhoneNumber,
      message: PHONE_NUMBER_MESSAGE,
    },
    required: false,
    type: "tel",
  },
  {
    autoComplete: "off",
    icon: FileText,
    label: "Subject",
    name: "subject",
    required: "Subject is required.",
    type: "text",
  },
];

const FIELD_CLASS =
  "min-h-14 w-full rounded-xl border bg-public-paper px-12 py-4 text-base text-public-ink transition-[border-color,box-shadow,background-color] duration-200 focus:bg-public-surface focus:outline-none";
const FIELD_IDLE_CLASS =
  "border-public-ink/15 focus:border-public-orange-ink focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-public-orange)_22%,transparent)]";
const FIELD_ERROR_CLASS = "border-red-700 focus:border-red-700";

function resizeMessageInput(event) {
  const textarea = event.target;
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function floatingLabelStyle({ error, focused, raised, textarea = false }) {
  const idleTransform = textarea
    ? "translate3d(0, 0, 0) scale(1)"
    : "translate3d(0, -50%, 0) scale(1)";
  const raisedTransform = textarea
    ? "translate3d(-8px, -40px, 0) scale(0.85)"
    : "translate3d(-8px, calc(-50% - 40px), 0) scale(0.85)";
  let color = "var(--color-public-muted)";
  if (error) {
    color = "#b91c1c";
  } else if (focused) {
    color = "var(--color-public-orange-ink)";
  }
  return {
    color,
    transform: raised ? raisedTransform : idleTransform,
    transformOrigin: "left center",
  };
}

function validateContactForm(values) {
  const nextErrors = {};

  for (const field of INPUT_FIELDS) {
    const value = values[field.name]?.trim() || "";
    if (field.required && !value) {
      nextErrors[field.name] = field.required;
    } else if (field.pattern && value && !field.pattern.accepts(value)) {
      nextErrors[field.name] = field.pattern.message;
    }
  }

  if (!values.message.trim()) {
    nextErrors.message = "Message cannot be empty.";
  }
  if (!values.consent) {
    nextErrors.consent = "Please agree to be contacted about this enquiry.";
  }

  return nextErrors;
}

const INITIAL_FORM_STATE = {
  announcement: "",
  buttonState: "idle",
  edited: {},
  errors: {},
  focusedField: null,
  formValues: EMPTY_FORM_VALUES,
  submitted: false,
  turnstileGeneration: 0,
};

// Moves focus to the success message once, when it replaces the form.
function focusOnMount(node) {
  node?.focus();
}

const PREFILLED = ["destination", "message", "subject"];

const prefillOf = (values) =>
  Object.fromEntries(PREFILLED.map((name) => [name, values?.[name] || ""]));

function createInitialFormState({ initialValues, intent }) {
  const prefill = prefillOf(initialValues);
  return {
    ...INITIAL_FORM_STATE,
    asksForPlace: Boolean(prefill.destination),
    formValues: { ...EMPTY_FORM_VALUES, ...prefill },
    intent,
    prefill,
  };
}

/** What the address asks for, in every field the visitor has not written in. */
function withPrefill(state, { initialValues, intent }) {
  const prefill = prefillOf(initialValues);
  const formValues = { ...state.formValues };
  for (const name of PREFILLED) {
    if (!state.edited[name] && formValues[name] === state.prefill[name]) {
      formValues[name] = prefill[name];
    }
  }
  return { ...state, asksForPlace: Boolean(formValues.destination), formValues, intent, prefill };
}

/** The subject and the message name the place until the visitor writes their own. */
function valuesFollowingPlace({ edited, formValues, intent }, destination) {
  const before = getContactIntentPrefill(intent, formValues.destination);
  const now = getContactIntentPrefill(intent, destination);
  const following = (name) =>
    !edited[name] && formValues[name] === before[name] ? now[name] : formValues[name];
  return {
    ...formValues,
    destination,
    message: following("message"),
    subject: following("subject"),
  };
}

function contactFormReducer(state, action) {
  const reducers = {
    PREFILL: () => withPrefill(state, action),
    SET_BUTTON: () =>
      state.buttonState === "processing" && action.buttonState === "idle"
        ? state
        : { ...state, buttonState: action.buttonState },
    SET_ERRORS: () => ({
      ...state,
      announcement: action.announcement ?? state.announcement,
      buttonState: action.buttonState ?? state.buttonState,
      errors: action.errors,
    }),
    SET_FIELD: () => {
      const nextErrors = { ...state.errors };
      delete nextErrors[action.name];
      return {
        ...state,
        edited: { ...state.edited, [action.name]: true },
        errors: nextErrors,
        formValues:
          action.name === "destination"
            ? valuesFollowingPlace(state, action.value)
            : { ...state.formValues, [action.name]: action.value },
      };
    },
    SET_FOCUSED: () => ({ ...state, focusedField: action.field }),
    START_ANOTHER: () => ({
      ...state,
      announcement: "",
      buttonState: "idle",
      submitted: false,
      turnstileGeneration: state.turnstileGeneration + 1,
    }),
    SUBMIT_ERROR: () => ({
      ...state,
      announcement: action.announcement,
      buttonState: "error",
      errors: action.errors,
      turnstileGeneration: state.turnstileGeneration + 1,
    }),
    SUBMIT_SUCCESS: () => ({
      ...state,
      announcement: "Your enquiry was received. Our team will contact you soon.",
      buttonState: "success",
      errors: {},
      formValues: EMPTY_FORM_VALUES,
      submitted: true,
    }),
  };
  const reduce = reducers[action.type];
  if (!reduce) {
    return state;
  }
  return reduce();
}

function useModernContactForm(initialValues, intent) {
  const [state, dispatch] = useReducer(
    contactFormReducer,
    { initialValues, intent },
    createInitialFormState
  );
  const { announcement, formValues, errors, focusedField, buttonState, submitted } = state;
  const turnstileTokenRef = useRef("");
  const formLoadedAtRef = useRef(0);
  const formRef = useRef(null);
  const submittingRef = useRef(false);
  const submissionRef = useRef(null);

  const messageRef = useRef(null);

  const handleTurnstileVerify = (token) => {
    turnstileTokenRef.current = token;
  };

  const handleTurnstileExpire = () => {
    turnstileTokenRef.current = "";
  };

  const updateFormValue = (event) => {
    const { checked, name, type, value } = event.target;
    dispatch({ name, type: "SET_FIELD", value: type === "checkbox" ? checked : value });
  };
  const clearFocusedField = () => dispatch({ field: null, type: "SET_FOCUSED" });
  const focusField = (event) => dispatch({ field: event.currentTarget.name, type: "SET_FOCUSED" });

  useEarlyInput("contact", formRef, (event) => {
    // The server refuses a form that was filled faster than anybody types, and this one was open before.
    formLoadedAtRef.current = Math.round(performance.timeOrigin);
    updateFormValue(event);
  });
  useFieldsOnBack(formRef);
  useEffect(() => {
    if (formLoadedAtRef.current === 0) {
      formLoadedAtRef.current = Date.now();
    }
  }, []);
  // A longer place can make the message a line longer.
  useEffect(() => {
    if (messageRef.current && formValues.message) {
      messageRef.current.style.height = "auto";
      messageRef.current.style.height = `${messageRef.current.scrollHeight}px`;
    }
  }, [formValues.message]);

  const focusFirstError = (validationErrors) => {
    const firstName = [...INPUT_FIELDS.map((field) => field.name), "message", "consent"].find(
      (name) => validationErrors[name]
    );
    if (firstName) {
      requestAnimationFrame(() => formRef.current?.elements.namedItem(firstName)?.focus());
    }
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }
    const validationErrors = validateContactForm(formValues);
    if (Object.keys(validationErrors).length > 0) {
      dispatch({
        announcement: "Please correct the highlighted fields.",
        buttonState: "error",
        errors: validationErrors,
        type: "SET_ERRORS",
      });
      focusFirstError(validationErrors);
      setTimeout(() => dispatch({ buttonState: "idle", type: "SET_BUTTON" }), 3000);
      return;
    }

    const turnstileToken = turnstileTokenRef.current;
    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      dispatch({
        announcement: "Please complete the security check before sending.",
        buttonState: "error",
        errors: { turnstile: "Please complete the security check before sending." },
        type: "SET_ERRORS",
      });
      setTimeout(() => dispatch({ buttonState: "idle", type: "SET_BUTTON" }), 3000);
      return;
    }

    submittingRef.current = true;
    dispatch({ buttonState: "processing", type: "SET_BUTTON" });
    // Cloudflare accepts a token once, so every send uses it up, a failed one too.
    turnstileTokenRef.current = "";
    try {
      const { company, ...fields } = formValues;
      const payload = {
        clientName: fields.name,
        company,
        consent: fields.consent,
        contactEmail: fields.email,
        contactMobile: fields.phone || undefined,
        destination: fields.destination || undefined,
        formLoadedAt: formLoadedAtRef.current,
        notes: `Subject: ${fields.subject}\n\n${fields.message}`,
        source: "Website",
        turnstileToken: turnstileToken || undefined,
      };
      const submission = submissionIdentity(submissionRef.current, payload);
      submissionRef.current = submission;
      const response = await fetch("/api/inbound-intents", {
        body: JSON.stringify(payload),
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": submission.key,
        },
        method: "POST",
      });

      if (response.ok) {
        dispatch({ type: "SUBMIT_SUCCESS" });
        formLoadedAtRef.current = Date.now();
        submissionRef.current = null;
      } else {
        const message = formatContactSubmissionError({
          message: await readJsonError(response),
          status: response.status,
        });
        dispatch({ announcement: message, errors: { form: message }, type: "SUBMIT_ERROR" });
        setTimeout(() => dispatch({ buttonState: "idle", type: "SET_BUTTON" }), 3000);
      }
    } catch {
      const message = formatContactSubmissionError();
      dispatch({ announcement: message, errors: { form: message }, type: "SUBMIT_ERROR" });
      setTimeout(() => dispatch({ buttonState: "idle", type: "SET_BUTTON" }), 3000);
    }
    submittingRef.current = false;
  };

  const startAnother = () => {
    dispatch({ type: "START_ANOTHER" });
    requestAnimationFrame(() => formRef.current?.querySelector('input[name="name"]')?.focus());
  };

  return {
    announcement,
    asksForPlace: state.asksForPlace,
    buttonState,
    clearFocusedField,
    errors,
    focusedField,
    focusField,
    formRef,
    formValues,
    handleTurnstileExpire,
    handleTurnstileVerify,
    messageRef,
    onSubmit,
    prefill: (values) => dispatch({ ...values, type: "PREFILL" }),
    startAnother,
    submitted,
    turnstileGeneration: state.turnstileGeneration,
    updateFormValue,
  };
}

function ContactFormSuccess({ onStartAnother }) {
  return (
    <div className="rounded-2xl border border-public-green/50 bg-public-green/15 p-6">
      <div className="flex items-start gap-4">
        <CheckCircle2 aria-hidden="true" className="mt-0.5 size-6 shrink-0 text-public-ink" />
        <div>
          <h3
            className="scroll-mt-32 font-semibold text-lg text-public-ink outline-none"
            ref={focusOnMount}
            tabIndex={-1}
          >
            Thank you, your enquiry is with us
          </h3>
          <p className="mt-2 text-public-ink/85 text-sm leading-6">
            Our team will reply with a proposal or next steps within two business days.
          </p>
          <button
            className="mt-4 inline-flex min-h-11 items-center rounded-full border border-public-ink/25 px-5 font-medium text-public-ink text-sm transition-colors hover:bg-public-green/25 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2"
            onClick={onStartAnother}
            type="button"
          >
            Send another enquiry
          </button>
        </div>
      </div>
    </div>
  );
}

function ContactEnquiryForm({ form }) {
  const {
    asksForPlace,
    buttonState,
    clearFocusedField,
    errors,
    focusField,
    focusedField,
    formRef,
    formValues,
    handleTurnstileExpire,
    handleTurnstileVerify,
    messageRef,
    onSubmit,
    submitted,
    turnstileGeneration,
    updateFormValue,
  } = form;

  return (
    <form
      {...PRIVATE_FORM}
      aria-busy={buttonState === "processing"}
      className="space-y-7"
      data-early-input="contact"
      hidden={submitted}
      noValidate
      onSubmit={onSubmit}
      ref={formRef}
    >
      {/* Honeypot — hidden from users; bots often fill every field */}
      <div aria-hidden="true" className="absolute -left-[9999px] size-0 overflow-hidden opacity-0">
        <label htmlFor="company">Company</label>
        <input
          autoComplete="off"
          disabled={buttonState === "processing"}
          id="company"
          name="company"
          onChange={updateFormValue}
          tabIndex={-1}
          type="text"
          value={formValues.company}
        />
      </div>

      {asksForPlace ? (
        <div>
          <label className="mb-2 block font-medium text-public-ink text-sm" htmlFor="destination">
            Destination
          </label>
          <input
            className="min-h-14 w-full rounded-xl border border-public-ink/15 bg-public-paper px-4 py-3 text-base text-public-ink transition-[border-color,box-shadow] duration-200 focus:border-public-orange-ink focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-public-orange)_22%,transparent)] focus:outline-none"
            disabled={buttonState === "processing"}
            id="destination"
            maxLength={80}
            name="destination"
            onChange={updateFormValue}
            type="text"
            value={formValues.destination}
          />
        </div>
      ) : null}
      {INPUT_FIELDS.map((field) => {
        const focused = focusedField === field.name;
        const raised = focused || Boolean(formValues[field.name]);
        return (
          <div className="relative" key={field.name}>
            <div className="absolute top-1/2 left-4 z-10 -translate-y-1/2 transform">
              <field.icon
                aria-hidden="true"
                className={`size-5 ${errors[field.name] ? "text-red-700" : "text-public-muted"}`}
              />
            </div>

            <label
              className="pointer-events-none absolute top-1/2 left-12 text-base transition-[color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
              htmlFor={field.name}
              style={floatingLabelStyle({
                error: Boolean(errors[field.name]),
                focused,
                raised,
              })}
            >
              {field.label}
            </label>

            <input
              aria-describedby={errors[field.name] ? `${field.name}-error` : undefined}
              aria-invalid={errors[field.name] ? "true" : "false"}
              aria-label={field.label}
              autoComplete={field.autoComplete}
              className={`${FIELD_CLASS} ${errors[field.name] ? FIELD_ERROR_CLASS : FIELD_IDLE_CLASS}`}
              disabled={buttonState === "processing"}
              id={field.name}
              name={field.name}
              onBlur={clearFocusedField}
              onChange={updateFormValue}
              onFocus={focusField}
              type={field.type}
              value={formValues[field.name]}
            />
            {errors[field.name] ? (
              <p
                className="mt-2 ml-1 flex items-center gap-1 text-red-700 text-sm"
                id={`${field.name}-error`}
              >
                <AlertCircle className="shrink-0" size={14} /> {errors[field.name]}
              </p>
            ) : null}
          </div>
        );
      })}

      <div className="relative">
        <div className="absolute top-5 left-4 z-10">
          <MessageSquare
            aria-hidden="true"
            className={`size-5 ${errors.message ? "text-red-700" : "text-public-muted"}`}
          />
        </div>

        <label
          className="pointer-events-none absolute top-5 left-12 text-base transition-[color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
          htmlFor="message"
          style={floatingLabelStyle({
            error: Boolean(errors.message),
            focused: focusedField === "message",
            raised: focusedField === "message" || Boolean(formValues.message),
            textarea: true,
          })}
        >
          Message
        </label>

        <textarea
          aria-describedby={errors.message ? "message-error" : undefined}
          aria-invalid={errors.message ? "true" : "false"}
          aria-label="Message"
          className={`${FIELD_CLASS} resize-none ${errors.message ? FIELD_ERROR_CLASS : FIELD_IDLE_CLASS}`}
          disabled={buttonState === "processing"}
          id="message"
          name="message"
          onBlur={clearFocusedField}
          onChange={updateFormValue}
          onFocus={focusField}
          onInput={resizeMessageInput}
          ref={messageRef}
          rows={4}
          value={formValues.message}
        />
        {errors.message ? (
          <p className="mt-2 ml-1 flex items-center gap-1 text-red-700 text-sm" id="message-error">
            <AlertCircle className="shrink-0" size={14} /> {errors.message}
          </p>
        ) : null}
      </div>

      <div>
        <label className="flex cursor-pointer items-start gap-3 text-public-ink/85 text-sm leading-6">
          <input
            aria-describedby={errors.consent ? "consent-help consent-error" : "consent-help"}
            aria-invalid={errors.consent ? "true" : "false"}
            checked={formValues.consent}
            className="mt-0.5 size-5 shrink-0 accent-[var(--color-public-orange-ink)]"
            disabled={buttonState === "processing"}
            name="consent"
            onChange={updateFormValue}
            type="checkbox"
          />
          <span id="consent-help">
            I agree that Citius Holidays may contact me about this enquiry.
          </span>
        </label>
        {errors.consent ? (
          <p className="mt-1 ml-8 flex items-center gap-1 text-red-700 text-sm" id="consent-error">
            <AlertCircle className="shrink-0" size={14} /> {errors.consent}
          </p>
        ) : null}
      </div>

      {errors.form || errors.turnstile ? (
        <p className="mt-1 ml-1 flex items-center gap-1 text-red-700 text-sm">
          <AlertCircle className="shrink-0" size={14} /> {errors.form || errors.turnstile}
        </p>
      ) : null}

      {TURNSTILE_SITE_KEY ? (
        <TurnstileWidget
          key={turnstileGeneration}
          onError={handleTurnstileExpire}
          onExpire={handleTurnstileExpire}
          onVerify={handleTurnstileVerify}
          siteKey={TURNSTILE_SITE_KEY}
        />
      ) : null}

      <div className="relative">
        <AnimatedSubmitButton isSubmitting={buttonState === "processing"} state={buttonState} />
        <EarlyPress className="mt-1 text-public-ink/85" />
      </div>
    </form>
  );
}

const PrefillContext = createContext(null);

/** Fills in what the address asks for once the server has read it. It draws nothing. */
export function ContactPrefill({ initialValues, intent }) {
  const prefill = use(PrefillContext);
  const { destination, message, subject } = initialValues;
  const fillIn = useEffectEvent((values) => prefill?.(values));
  useEffect(() => {
    fillIn({ initialValues: { destination, message, subject }, intent });
  }, [destination, intent, message, subject]);
  return null;
}

/** `fromAddress` holds a `ContactPrefill` that may come later than the form. */
export default function ModernContactForm({ fromAddress = null, initialValues, intent = null }) {
  const form = useModernContactForm(initialValues, intent);

  return (
    <div className="w-full">
      <div className="mb-10">
        <h2 className="font-heading font-semibold text-2xl text-public-ink tracking-[-0.01em] sm:text-3xl">
          Let&apos;s Start a Conversation
        </h2>
        <p className="mt-3 max-w-[52ch] text-pretty text-public-muted leading-7">
          Tell us about your travel or event needs, and we&apos;ll reply with a proposal or next
          steps.
        </p>
      </div>

      <p aria-live="polite" className="sr-only" role="status">
        {form.announcement}
      </p>
      {form.submitted ? <ContactFormSuccess onStartAnother={form.startAnother} /> : null}
      <ContactEnquiryForm form={form} />
      <PrefillContext value={form.prefill}>{fromAddress}</PrefillContext>
    </div>
  );
}
