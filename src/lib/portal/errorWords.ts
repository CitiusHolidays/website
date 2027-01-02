import { isRuntimeObject, isRuntimeString } from "../runtimeValues";

/** What the language itself throws. A failed `fetch` is a `TypeError` in every browser. */
const CODE_ERRORS = new Set([
  "AggregateError",
  "EvalError",
  "InternalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);
/** An error the server did not word for people, as Convex hands it on. */
const SERVER_ERROR = /^\[CONVEX |^server error\b|server error\s+called by client/i;

/** What the server refused with, or what our own code says. It may be a code, such as "FORBIDDEN". */
export function errorAsSent<Cause>(error: Cause): string | undefined {
  if (!isRuntimeObject(error)) {
    return;
  }
  const data = "data" in error ? error.data : undefined;
  if (isRuntimeString(data) && data.trim()) {
    return data;
  }
  if (isRuntimeObject(data) && "message" in data && isRuntimeString(data.message)) {
    return data.message;
  }
  const message = "message" in error ? error.message : undefined;
  const isMadeByCode =
    ("name" in error && isRuntimeString(error.name) && CODE_ERRORS.has(error.name)) ||
    (globalThis.DOMException !== undefined && error instanceof DOMException);
  return isRuntimeString(message) && message.trim() && !(isMadeByCode || SERVER_ERROR.test(message))
    ? message
    : undefined;
}

/** A code for programs, such as "FORBIDDEN": never words for a person. */
const CODE = /^[A-Z][A-Z\d]*(?:_[A-Z\d]+)*$/;
/** What a person reads for the codes that say more than "it did not work". */
const NEEDS_A_DEVELOPER =
  "Nothing was changed, because the saved setting of one of these features cannot be used. Ask a developer to repair it.";
const CODE_WORDS = new Map([
  ["ALREADY_REVIEWED", "Somebody decided on this check-in meanwhile. Close this and look again."],
  ["CHECK_IN_NOT_FOUND", "This check-in was deleted meanwhile, so there is nothing to change."],
  ["CORRUPT_OPERATIONAL_CONTROL", NEEDS_A_DEVELOPER],
  ["FORBIDDEN", "You do not have access to change this. Ask Operations or an Admin."],
  [
    "NO_OFFICE_ASSIGNED",
    "This person has no office yet, so their times cannot be saved. An Admin can choose one for them on this page, in Office setup under Staff. Then add the times again.",
  ],
  ["NO_STAFF_PROFILE", "Your staff profile is not active. Ask an Admin."],
  [
    "OPERATIONAL_CHANGE_SET_UNDO_UNAVAILABLE",
    "This change cannot be undone any more, because it was already undone or there is a newer change.",
  ],
  ["OPERATIONAL_CONTROL_RELEASE_SETUP_REQUIRED", NEEDS_A_DEVELOPER],
  [
    "OPERATIONAL_CONTROL_TEMPORARY_CHANGE_ACTIVE",
    "One of these features is on a timed change, so nothing was applied. Wait until it ends. You can undo only the latest change.",
  ],
  [
    "PRODUCTION_TEST_RUN_ALREADY_ACTIVE",
    "An earlier test is not finished, so you cannot start a new one. Resume it first.",
  ],
  [
    "STALE_OPERATIONAL_CHANGE_SET",
    "Somebody changed one of these features in the meantime, so nothing was applied. Check your changes, then apply them again.",
  ],
]);

/**
 * The words of an error that were written for a person. Undefined for a browser's or JavaScript's own
 * text, such as "Failed to fetch", and for a code without words here, so that whoever shows it uses
 * their own plain line.
 */
export function errorWords<Cause>(error: Cause): string | undefined {
  const words = errorAsSent(error);
  const code = words?.trim() ?? "";
  return CODE.test(code) ? CODE_WORDS.get(code) : words;
}
