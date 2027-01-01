import { expect, test } from "bun:test";
import { answerEarlyForm } from "./route";

const SITE = "https://www.citiusholidays.com";
function sent(referer?: string) {
  const headers = new Headers({ host: "www.citiusholidays.com" });
  if (referer) {
    headers.set("referer", referer);
  }
  return new Request(`${SITE}/api/early-form`, {
    body: new URLSearchParams({ email: "asha@example.test", password: "a made-up secret" }),
    headers,
    method: "POST",
  });
}

test.each([
  ["the page it was on", `${SITE}/auth/guest`, "/auth/guest"],
  [
    "that page with what it needs",
    `${SITE}/auth/guest?returnTo=%2Faccount&password=x`,
    "/auth/guest?returnTo=%2Faccount",
  ],
  ["Home, without a page to go back to", undefined, "/"],
  ["Home, when another site sent it", "https://evil.test/auth/guest", "/"],
  ["a page of this site only", `${SITE}//evil.test/x`, "/evil.test/x"],
])("Leads back to %s", async (_name, referer, location) => {
  const request = sent(referer);
  const answer = answerEarlyForm(request);
  expect(answer.status).toBe(303);
  expect(answer.headers.get("location")).toBe(location);
  expect(answer.headers.get("set-cookie")).toBeNull();
  // Neither read nor repeated.
  expect(request.bodyUsed).toBe(false);
  expect(await answer.text()).toBe("");
});
