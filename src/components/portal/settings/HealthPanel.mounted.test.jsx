import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

let health;
let signedIn = true;
mock.module("@convex/_generated/api", () => ({ api: { crm: { health: { lastWeek: "health" } } } }));
mock.module("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: signedIn, isLoading: false }),
  useQuery: (_reference, args) => (args === "skip" ? undefined : health),
}));

const dom = new JSDOM("<!doctype html><html><body></body></html>");
let HealthPanel;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of ["document", "HTMLElement", "Element", "Node", "Event"]) {
    globalThis[key] = dom.window[key];
  }
  ({ HealthPanel } = await import("./HealthPanel"));
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function draw(value) {
  health = value;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<HealthPanel />));
  const text = container.textContent;
  await act(async () => root.unmount());
  return text;
}
const answers = (over) => ({
  failed: 0,
  feature: "concierge",
  finished: 0,
  lastAt: null,
  slowMs: null,
  stopped: 0,
  typicalMs: null,
  ...over,
});

test("While it loads it claims nothing", async () => {
  const text = await draw(undefined);
  expect(text).not.toContain("Unknown");
  expect(text).not.toContain("No sign-in email");
});

test("Without records it says so, and that it does not know", async () => {
  const text = await draw({
    answers: [answers()],
    answersComplete: true,
    emails: { failures: [], notSent: 0, sent: 0, waiting: 0 },
    emailsComplete: true,
  });
  expect(text).toContain("No sign-in email was recorded in the last 7 days.");
  expect(text).toContain("No answer was recorded in the last 7 days.");
  expect(text).toContain("SentUnknown");
});

test("A failure shows what happened and what to do, and a cut-off count says so", async () => {
  const text = await draw({
    answers: [answers({ failed: 1, finished: 9, lastAt: 1, slowMs: 4200, typicalMs: 1500 })],
    answersComplete: false,
    emails: {
      failures: [{ count: 1, lastAt: 1, purpose: "password_reset", reason: "provider_rejected" }],
      notSent: 1,
      sent: 3,
      waiting: 0,
    },
    emailsComplete: true,
  });
  expect(text).toContain("Password link, once");
  expect(text).toContain("The email service refused it.");
  expect(text).toContain("Ask the person to request a new password link.");
  expect(text).toContain("1.5 s");
  expect(text).not.toContain("facts");
  expect(text.match(/This counts the latest 2,000/gu)).toHaveLength(1);
});

test("When the sign-in ends, the figures on screen stay", async () => {
  health = {
    answers: [answers({ finished: 9, lastAt: 1 })],
    answersComplete: true,
    emails: { failures: [], notSent: 0, sent: 41, waiting: 0 },
    emailsComplete: true,
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<HealthPanel />));
  signedIn = false;
  await act(async () => root.render(<HealthPanel />));
  signedIn = true;
  expect(container.textContent).toContain("Sent41");
  await act(async () => root.unmount());
});
