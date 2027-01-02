import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { act } from "react";

/**
 * Every form outside the Staff Workspace, filled in and sent the way a visitor does: what was typed
 * must leave the page. A new file with a form fails here until it is told how to open it.
 */
const SRC = join(import.meta.dir, "..");
const CODE = /\.[jt]sx?$/;
const ELSEWHERE = /\.test\.|portal|flows\//;
const A_FORM = /<form\b/;
const COMMENTS = /\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm;
const FEEDBACK_TOKEN = "f".repeat(43);

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: `https://www.citius.test/form?token=reset-token&from=guest#${FEEDBACK_TOKEN}`,
});
const searchParams = new URLSearchParams("token=reset-token&from=guest");
const nothing = () => undefined;
mock.module("next/navigation", () => ({
  redirect: nothing,
  usePathname: () => "/form",
  useRouter: () => ({ prefetch: nothing, push: nothing, refresh: nothing, replace: nothing }),
  useSearchParams: () => searchParams,
}));
mock.module("next/image", () => ({
  default: ({ alt }) => <span aria-label={alt} role="img" />,
}));

/** How to reach each form: what to draw, which button opens it, and where it is sent. */
const FORMS = {
  "app/(auth)/auth/forgot-password/page.client.js": [
    { draw: ({ default: Page }) => <Page />, sentTo: "/request-password-reset" },
  ],
  "app/(auth)/auth/reset-password/page.client.js": [
    { draw: ({ default: Page }) => <Page />, sentTo: "/reset-password" },
  ],
  "components/account/AccountDeletionSection.tsx": [
    {
      draw: ({ AccountDeletionSection }) => <AccountDeletionSection navigate={nothing} />,
      open: "Delete my account",
      sentTo: "/api/account/deletion",
      typed: { text: "DELETE" },
    },
  ],
  "components/account/payments/PaymentParts.tsx": [
    {
      draw: ({ PaymentNotice }) => (
        <PaymentNotice
          checkAgain={nothing}
          name="Visitor"
          notice={{ action: "add_phone", message: "", title: "Add your number", tone: "plain" }}
          payAgain={nothing}
          returnPath="/account"
        />
      ),
      sentTo: "/api/profile",
    },
  ],
  "components/account/TripReminder.js": [
    {
      draw: ({ TripReminder, useTripReminders }) => {
        const Reminder = () => (
          <TripReminder
            referenceNow={0}
            reminders={useTripReminders({ available: true })}
            trip={{ confirmedOfferId: "offer", destination: "Baku", travelEndDate: "2099-01-05" }}
          />
        );
        return <Reminder />;
      },
      open: "Day plan reminders for Baku",
      sentTo: "/api/account/reminders",
    },
  ],
  "components/auth/AuthLoginForm.js": [
    { from: "components/auth/AuthLoginPageClient.js", mode: "signin", sentTo: "/sign-in/email" },
    { from: "components/auth/AuthLoginPageClient.js", mode: "signup", sentTo: "/sign-up/email" },
  ].map((form) => ({
    ...form,
    draw: ({ default: Page }) => <Page initialMode={form.mode} variantId="guest" />,
  })),
  // These two send nothing to an address. LeaderboardLive.mounted.test.tsx and
  // PlaceRow.mounted.test.tsx fill them in and see where the words go.
  "components/sacredBharat/passport/LeaderboardLive.tsx": [],
  "components/sacredBharat/passport/PlaceRow.tsx": [],
  "components/travelerFeedback/TravelerFeedbackForm.tsx": [
    { draw: ({ default: Form }) => <Form />, sentTo: "/api/tour-feedback/submit" },
  ],
  "components/ui/ChatbotComposer.js": [
    {
      draw: ({ default: Chatbot }) => <Chatbot />,
      from: "components/ui/Chatbot.js",
      open: "chat",
      sentTo: "/api/chat",
    },
  ],
  "components/ui/ConciergeContactHandoff.js": [
    {
      draw: ({ ConciergeContactHandoff }) => <ConciergeContactHandoff />,
      open: "Ask Citius to contact me",
      sentTo: "/api/inbound-intents",
    },
  ],
  "components/ui/ModernContactForm.js": [
    { draw: ({ default: Form }) => <Form />, sentTo: "/api/inbound-intents" },
  ],
};

const originalFetch = globalThis.fetch;
let createRoot;
let root;
let sent = [];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { window } = dom;
  for (const name of [
    "document",
    "Element",
    "Event",
    "FocusEvent",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "SVGElement",
    "FormData",
  ]) {
    globalThis[name] = window[name];
  }
  globalThis.window = window;
  globalThis.location = window.location;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  window.matchMedia = () => ({
    addEventListener: nothing,
    addListener: nothing,
    matches: false,
    removeEventListener: nothing,
    removeListener: nothing,
  });
  globalThis.matchMedia = window.matchMedia;
  window.HTMLElement.prototype.scrollIntoView = nothing;
  window.HTMLElement.prototype.scrollTo = nothing;
  window.HTMLElement.prototype.attachEvent = nothing;
  window.HTMLElement.prototype.detachEvent = nothing;
  ({ createRoot } = await import("react-dom/client"));
});

afterEach(async () => {
  await act(() => root?.unmount());
  document.body.replaceChildren();
  globalThis.fetch = originalFetch;
  sent = [];
});
afterAll(() => dom.window.close());

/** Every address answers as if all is well, and keeps what it was sent. */
function answerEverything() {
  globalThis.fetch = async (address, init) => {
    const request = address instanceof Request ? address : null;
    const body = init?.body ?? (await request?.text());
    sent.push({ address: String(request?.url ?? address), body: String(body ?? "") });
    return Response.json({
      expiresAt: Date.now() + 1_000_000,
      maxPhotoBytes: 1000,
      maxPhotos: 8,
      ok: true,
      publicTripLabel: "Greece",
      reference: "R-1",
      responseId: "r-1",
      status: "ready",
      success: true,
      user: { email: "x", id: "u" },
    });
  };
}

const visible = (field) => !(field.closest('[aria-hidden="true"], [hidden]') || field.disabled);
const TYPED = {
  date: "2027-03-04",
  email: "visitor@public.test",
  number: "3",
  password: "Long-Enough-1!",
  tel: "+919800000001",
};

function fill(field, typed) {
  if (field.type === "checkbox") {
    field.click();
    return null;
  }
  if (field.tagName === "SELECT") {
    return null;
  }
  const words = typed?.[field.type] ?? TYPED[field.type] ?? `Words for ${field.name || "it"}`;
  const { prototype } =
    field.tagName === "TEXTAREA" ? dom.window.HTMLTextAreaElement : dom.window.HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, words);
  field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  return words;
}

const later = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

/** Some of it is loaded when it is first opened. */
async function appears(find, tries = 100) {
  const found = find();
  if (found || tries === 0) {
    return found;
  }
  await later();
  return await appears(find, tries - 1);
}

/** Opens a form as a visitor would and fills in every field they can see. */
async function fillIn({ draw, from, open, typed }) {
  answerEverything();
  const module = await import(join(SRC, from));
  const place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
  await act(() => root.render(draw(module)));
  await later();
  if (open) {
    const button = [...document.querySelectorAll('button, [role="switch"]')].find((each) =>
      (each.getAttribute("aria-label") ?? each.textContent).includes(open)
    );
    await act(() => button.click());
    await later();
  }
  const form = await appears(() => document.querySelector("form"));
  const words = [];
  for (const field of [...form.querySelectorAll("input, textarea, select")].filter(visible)) {
    act(() => {
      words.push(fill(field, typed));
    });
  }
  sent = [];
  return { form, words: words.filter(Boolean) };
}

const press = (form) => act(() => form.querySelector('button[type="submit"]').click());

const files = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((file) => CODE.test(file) && !ELSEWHERE.test(file))
  .filter((file) => A_FORM.test(readFileSync(join(SRC, file), "utf8").replace(COMMENTS, "")))
  .sort();

describe("every form outside the Staff Workspace", () => {
  test("is known here", () => {
    expect(files).toEqual(Object.keys(FORMS).sort());
  });

  for (const [file, ways] of Object.entries(FORMS)) {
    for (const { draw, from = file, mode, open, sentTo, typed } of ways) {
      test(`${file}${mode ? ` to ${mode}` : ""} sends what was typed`, async () => {
        const { form, words } = await fillIn({ draw, from, open, typed });
        await press(form);
        const order = await appears(() => sent.find(({ address }) => address.includes(sentTo)));
        expect(order?.address).toContain(sentTo);
        const missing = words.filter((each) => !order.body.includes(each));
        expect(missing).toEqual([]);
        expect(words.length).toBeGreaterThan(0);
      });

      // The address behind this one refuses a wrong email itself, and the form shows its words.
      if (sentTo === "/api/inbound-intents" && open) {
        continue;
      }
      test(`${file}${mode ? ` to ${mode}` : ""} is not sent with a wrong email address`, async () => {
        const { form } = await fillIn({ draw, from, open, typed: { ...typed, email: "visitor" } });
        const asksForEmail = form.querySelector('input[type="email"]') !== null;
        await press(form);
        await later();
        const left = sent.some(({ address }) => address.includes(sentTo));
        expect(asksForEmail && left).toBe(false);
      });
    }
  }
});
