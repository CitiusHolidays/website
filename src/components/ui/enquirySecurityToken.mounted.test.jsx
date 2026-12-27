import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/contact",
});
const originalFetch = globalThis.fetch;
const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const ANOTHER = /another/i;
let createRoot;
let ModernContactForm;
let ConciergeContactHandoff;
let issued = 0;

beforeAll(async () => {
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-site-key";
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "Element",
    "Event",
    "FocusEvent",
    "HTMLElement",
    "Node",
    "SVGElement",
    "sessionStorage",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;
  dom.window.turnstile = {
    remove: () => undefined,
    render: (_container, options) => {
      issued += 1;
      options.callback(`token-${issued}`);
      return `widget-${issued}`;
    },
  };
  ({ createRoot } = await import("react-dom/client"));
  ({ default: ModernContactForm } = await import("./ModernContactForm"));
  ({ ConciergeContactHandoff } = await import("./ConciergeContactHandoff"));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  document.body.replaceChildren();
});

afterAll(() => {
  if (originalSiteKey === undefined) {
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  } else {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
  }
  dom.window.close();
});

/** Refuses a token it has seen, as Cloudflare does. Answers with the given statuses, then 201. */
function serverAnswering(...statuses) {
  const bodies = [];
  const seen = new Set();
  globalThis.fetch = mock((_url, { body }) => {
    const sent = JSON.parse(body);
    bodies.push(sent);
    if (seen.has(sent.turnstileToken)) {
      return Promise.resolve(Response.json({ error: "Security" }, { status: 403 }));
    }
    seen.add(sent.turnstileToken);
    const status = statuses.shift() ?? 201;
    return Promise.resolve(Response.json({ accepted: status === 201 }, { status }));
  });
  return bodies;
}

function setValue(container, name, value) {
  const input = container.querySelector(`[name="${name}"]`);
  const prototype =
    input.tagName === "TEXTAREA"
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value);
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  const submit = async () =>
    await act(async () => {
      container
        .querySelector("form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  return { container, submit, unmount: async () => await act(async () => root.unmount()) };
}

async function fillContactForm(container, phone = "") {
  await act(() => {
    setValue(container, "name", "Ravi Shah");
    setValue(container, "email", "ravi@example.com");
    setValue(container, "subject", "Kerala");
    setValue(container, "message", "Please call me.");
    setValue(container, "phone", phone);
    container.querySelector('[name="consent"]').click();
  });
}

test("the contact form can be sent again after a failure", async () => {
  const bodies = serverAnswering(503);
  const { container, submit, unmount } = await mount(<ModernContactForm />);
  await fillContactForm(container);
  await submit();
  expect(container.textContent).not.toContain("your enquiry is with us");
  await submit();
  expect(container.textContent).toContain("your enquiry is with us");
  expect(new Set(bodies.map(({ turnstileToken }) => turnstileToken)).size).toBe(2);
  await unmount();
});

test("the contact form can send a second enquiry", async () => {
  const bodies = serverAnswering();
  const { container, submit, unmount } = await mount(<ModernContactForm />);
  await fillContactForm(container);
  await submit();
  await act(async () =>
    [...container.querySelectorAll("button")]
      .find(({ textContent }) => ANOTHER.test(textContent))
      .click()
  );
  await fillContactForm(container);
  await submit();
  expect(bodies).toHaveLength(2);
  expect(container.textContent).toContain("your enquiry is with us");
  await unmount();
});

test("the chat's contact form can be sent again after a failure", async () => {
  const bodies = serverAnswering(503);
  const { container, submit, unmount } = await mount(<ConciergeContactHandoff />);
  await act(async () => container.querySelector('button[aria-expanded="false"]').click());
  await act(() => {
    setValue(container, "clientName", "Ravi Shah");
    setValue(container, "contactEmail", "ravi@example.com");
    container.querySelector('[name="consent"]').click();
  });
  await submit();
  expect(container.textContent).not.toContain("Request received");
  await submit();
  expect(container.textContent).toContain("Request received");
  expect(bodies).toHaveLength(2);
  await unmount();
});

test.each(["98765 43210", "+91 98765 43210", "09876543210"])(
  "the contact form takes the phone number %s",
  async (phone) => {
    const bodies = serverAnswering();
    const { container, submit, unmount } = await mount(<ModernContactForm />);
    await fillContactForm(container, phone);
    await submit();
    expect(bodies).toMatchObject([{ contactMobile: phone }]);
    await unmount();
  }
);
