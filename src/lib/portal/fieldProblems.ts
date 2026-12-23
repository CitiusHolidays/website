import { REAL_DATE_MESSAGE } from "./realDate";

/** What each field needs, by the id of the field a person sees, in the order they meet them. */
export interface FieldProblems {
  byId: Record<string, string>;
  /** Problems whose field is not on screen, so they are never swallowed. */
  loose: string[];
}

/** What a form's own rules found, by the field's name in it (`data-field-key`). Empty is fine. */
export type NamedProblems = Readonly<Record<string, string | null | undefined>>;

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Fields inside an element with this attribute are checked by their own button, not by the form. */
const OWN_CHECKS = "[data-own-checks]";
const LONGEST_NAMED_LABEL = 4;
const REQUIRED_MARK = /\s*\*$/;
const SPACES = /\s+/;

/** A list keeps its value in a hidden input after its button, and the button is what people see. */
function visibleField(control: HTMLElement): HTMLElement | null {
  if (control.getAttribute("aria-hidden") !== "true") {
    return control;
  }
  let sibling = control.previousElementSibling;
  while (sibling && !sibling.matches('[data-slot="select-trigger"]')) {
    sibling = sibling.previousElementSibling;
  }
  return sibling instanceof HTMLElement ? sibling : null;
}

function missingMessage(control: FormControl, field: HTMLElement) {
  if (control.type === "file") {
    return "Choose a file.";
  }
  if (field.dataset.fieldType === "date" || control.type === "date") {
    return "Enter a date as DD/MM/YYYY.";
  }
  const picks = field !== control || control.tagName === "SELECT";
  const label = (field.dataset.fieldLabel ?? "").replace(REQUIRED_MARK, "");
  // A long label or a question does not read as "Enter …".
  if (!label || label.endsWith("?") || label.split(SPACES).length > LONGEST_NAMED_LABEL) {
    return picks ? "Choose an option." : "Fill in this field.";
  }
  return `${picks ? "Select" : "Enter"} ${label}.`;
}

/** The browser holds something it cannot read as this kind of value. */
function halfFilledMessage(type: string) {
  if (type === "date") {
    return REAL_DATE_MESSAGE;
  }
  return type === "time" ? "Enter the time as HH:MM." : "Enter a number.";
}

function stepMessage(step: string) {
  const decimals = step.split(".")[1]?.length ?? 0;
  if (decimals === 0) {
    return "Enter a whole number.";
  }
  return decimals === 1
    ? `Enter a number in steps of ${step}.`
    : `Enter a number with ${decimals} decimals or fewer.`;
}

/** The control's own rules (required, number, range, email) in our words. Empty when it is fine. */
function ownMessage(control: FormControl, field: HTMLElement) {
  const { validity } = control;
  if (!control.willValidate || validity.valid) {
    return "";
  }
  if (validity.badInput) {
    return halfFilledMessage(control.type);
  }
  if (validity.valueMissing) {
    return missingMessage(control, field);
  }
  if (validity.typeMismatch && control.type === "email") {
    return "Enter a valid email address.";
  }
  if (control instanceof HTMLInputElement) {
    if (validity.rangeUnderflow) {
      return `Enter ${control.min} or more.`;
    }
    if (validity.rangeOverflow) {
      return `Enter ${control.max} or less.`;
    }
    if (validity.stepMismatch) {
      return stepMessage(control.step);
    }
  }
  return control.validationMessage || "Check this field.";
}

function isControl(element: HTMLElement): element is FormControl {
  return element.matches("input, select, textarea");
}

/**
 * What a date field says about text that is not a date. The browser finds nothing wrong with it, and
 * the form's values do not have it: saving would drop it without a word.
 */
function unreadMessage(control: FormControl) {
  return control.willValidate ? (control.dataset.invalidMessage ?? "") : "";
}

/** The field `element` belongs to, unless its own button checks it. */
function fieldFor(element: HTMLElement, root: HTMLElement) {
  return element.parentElement?.closest(OWN_CHECKS) === root.closest(OWN_CHECKS)
    ? visibleField(element)
    : null;
}

/** Everything in `root` that needs attention, all of it at once. */
export function findFieldProblems(root: HTMLElement, named: NamedProblems = {}): FieldProblems {
  const byId: Record<string, string> = {};
  const loose: string[] = [];
  const placed = new Set<string>();
  for (const element of root.querySelectorAll<HTMLElement>(
    "input, select, textarea, [data-field-key]"
  )) {
    const field = fieldFor(element, root);
    if (!field) {
      continue;
    }
    const key = field.dataset.fieldKey ?? "";
    const message = isControl(element)
      ? unreadMessage(element) || named[key] || ownMessage(element, field)
      : named[key];
    if (key) {
      placed.add(key);
    }
    if (!message || byId[field.id]) {
      continue;
    }
    if (field.id) {
      byId[field.id] = message;
    } else {
      loose.push(message);
    }
  }
  for (const [key, message] of Object.entries(named)) {
    if (message && !placed.has(key)) {
      loose.push(message);
    }
  }
  return { byId, loose };
}
