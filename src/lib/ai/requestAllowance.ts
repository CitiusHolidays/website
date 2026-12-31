import type { JsonValue } from "@/lib/jsonValue";
import { isRuntimeNumber } from "../runtimeValues";

/** The account has few free requests a day, so one question may cost this many, whatever happens. */
export const MODEL_REQUESTS_PER_QUESTION = 3;

/**
 * What the server may spend on one request. It cannot know that a request goes on with an earlier
 * question, so the browser says what is left of it. That can only lower the limit: anything else
 * gets what a new question gets.
 */
export function modelRequestsAllowed(requestsLeft: JsonValue | undefined): number {
  return isRuntimeNumber(requestsLeft) && Number.isFinite(requestsLeft)
    ? Math.max(1, Math.min(MODEL_REQUESTS_PER_QUESTION, Math.floor(requestsLeft)))
    : MODEL_REQUESTS_PER_QUESTION;
}

/**
 * What is left of one question's requests, kept by the browser. The server says how many it used
 * just before the first word. A request lost before that may have used all it was given, so it
 * counts as all.
 */
export class RequestAllowance {
  left = MODEL_REQUESTS_PER_QUESTION;
  private given = 0;

  giveAll(): number {
    this.given = this.left;
    this.left = 0;
    return this.given;
  }

  used(requests: number): void {
    this.left = Math.max(0, this.given - Math.max(1, requests));
  }
}
