import type { JsonValue } from "../jsonValue";

const STRING_OR_NUMBER = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const WHOLE_NUMBER = /^-?\d+$/;

/**
 * JSON.parse for Cashfree text. Some ids arrive as bare numbers, and one too long for a JavaScript
 * number would come out as a different id, so such a number is read as a string of its own digits.
 * Throws SyntaxError on text that is not JSON.
 */
export function parseCashfreeJson(text: string): JsonValue {
  const parsed: JsonValue = JSON.parse(text);
  let kept = false;
  const exact = text.replace(STRING_OR_NUMBER, (token) => {
    if (!WHOLE_NUMBER.test(token) || Number.isSafeInteger(Number(token))) {
      return token;
    }
    kept = true;
    return `"${token}"`;
  });
  return kept ? JSON.parse(exact) : parsed;
}
