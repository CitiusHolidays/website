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

/**
 * The words of an error that were written for a person. Undefined for a browser's or JavaScript's own
 * text, such as "Failed to fetch", so that whoever shows it uses their own plain line.
 */
export function errorWords<Cause>(error: Cause): string | undefined {
  const words = errorAsSent(error);
  return words?.trim() === "FORBIDDEN"
    ? "You do not have access to change this. Ask Operations or an Admin."
    : words;
}
