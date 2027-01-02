import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { EARLY_FORM_PATH } from "@/lib/privateForm";
import { getContactIntentPrefill } from "@/lib/public/contactIntent";

/** Every form that the server draws, typed in before React starts. */
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/contact",
});
const parts = {};
const signIns = [];
const sent = [];
const originalFetch = globalThis.fetch;
let root;

mock.module("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
// Without a bundler a picture has no size of its own.
mock.module("next/image", () => ({ default: () => null }));
mock.module("@/lib/auth-client", () => ({
  authClient: {},
  signInWithEmail: (given) => {
    signIns.push(given);
    return Promise.resolve({ error: { code: "INVALID_EMAIL_OR_PASSWORD", message: "" } });
  },
  signInWithGoogle: () => Promise.resolve(null),
  signUpWithEmail: (given) => {
    signIns.push(given);
    return Promise.resolve({ error: { code: "INVALID_EMAIL_OR_PASSWORD", message: "" } });
  },
  useSession: () => ({ data: null }),
}));
mock.module("@/components/sacredBharat/map/SacredMap", () => ({ default: () => null }));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "Element",
    "Event",
    "FocusEvent",
    "HTMLElement",
    "HTMLInputElement",
    "MutationObserver",
    "Node",
    "SVGElement",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.matchMedia = () => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    matches: false,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  });
  globalThis.fetch = (url, { body }) => {
    sent.push({ body: JSON.parse(body), url });
    return Promise.resolve(Response.json({ accepted: true }, { status: 201 }));
  };
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("react-dom/server"),
    import("@/components/ui/ModernContactForm"),
    import("@/components/auth/AuthLoginPageClient"),
    import("@/components/sacredBharat/passport/PlacesScreen"),
    import("@/components/sacredBharat/passport/filter"),
  ]);
  const [client, server, contact, auth, places, filter] = loaded;
  Object.assign(parts, {
    AuthLogin: auth.default,
    addressOf: filter.addressOf,
    ContactForm: contact.default,
    ContactPrefill: contact.ContactPrefill,
    createRoot: client.createRoot,
    hydrateRoot: client.hydrateRoot,
    Places: places.default,
    renderToString: server.renderToString,
  });
});
afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  sent.length = 0;
  signIns.length = 0;
  document.body.replaceChildren();
});
afterAll(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
  dom.window.close();
});

const field = (name) => document.querySelector(`[name="${name}"]`);
/** What the server sends. React has not seen it yet. */
function draw(page) {
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = parts.renderToString(page);
  return () =>
    act(async () => {
      root = parts.hydrateRoot(container, page);
      await Promise.resolve();
    });
}
const send = () =>
  act(async () => {
    document
      .querySelector("form")
      .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
const typeNow = (name, text) =>
  act(() => {
    const element = field(name);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(
      element,
      text
    );
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
const TYPED = {
  email: "asha@example.test",
  message: "Kashmir in May.\nFor two.",
  name: "Asha Rao",
  phone: "+91 98000 00000",
};

test("Contact sends what was typed and ticked before the scripts", async () => {
  const start = draw(<parts.ContactForm initialValues={{ message: "", subject: "" }} />);
  for (const [name, text] of Object.entries(TYPED)) {
    field(name).value = text;
  }
  field("consent").checked = true;
  await start();
  await typeNow("subject", "A trip");
  await send();
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toMatchObject({
    clientName: TYPED.name,
    consent: true,
    contactEmail: TYPED.email,
    contactMobile: TYPED.phone,
    notes: `Subject: A trip\n\n${TYPED.message}`,
  });
  // The server refuses what was filled faster than three seconds after this.
  expect(sent[0].body.formLoadedAt).toBe(Math.round(performance.timeOrigin));
});

test("When React draws the form again, the words and the cursor are in the new one", async () => {
  const page = <parts.ContactForm initialValues={{ message: "", subject: "" }} />;
  draw(page);
  const drawn = field("message");
  field("name").value = TYPED.name;
  drawn.value = TYPED.message;
  field("consent").checked = true;
  drawn.focus();
  drawn.setSelectionRange(7, 7);
  // As React does it when something else on the page changes while it starts.
  await act(async () => {
    root = parts.createRoot(document.querySelector("form").parentElement.parentElement);
    root.render(page);
    await Promise.resolve();
  });
  expect(drawn.isConnected).toBe(false);
  expect(field("message").value).toBe(TYPED.message);
  expect(document.activeElement).toBe(field("message"));
  expect(field("message").selectionStart).toBe(7);
  await typeNow("subject", "A trip");
  await typeNow("email", TYPED.email);
  await send();
  expect(sent[0]?.body).toMatchObject({
    clientName: TYPED.name,
    consent: true,
    notes: `Subject: A trip\n\n${TYPED.message}`,
  });
});

test("Leaving Contact lets the browser keep its fields for Back", async () => {
  const start = draw(<parts.ContactForm initialValues={{ message: "", subject: "" }} />);
  // With "off" in the page that is loaded again, the browser would leave the subject empty.
  expect(field("subject").hasAttribute("autocomplete")).toBe(false);
  await start();
  expect(field("subject").getAttribute("autocomplete")).toBe("off");
  await typeNow("name", TYPED.name);
  // A browser keeps a field only when it differs from what the page was drawn with.
  expect(field("name").defaultValue).toBe(TYPED.name);
  dom.window.dispatchEvent(new dom.window.Event("pagehide"));
  expect(field("name").defaultValue).toBe("");
  expect(field("name").value).toBe(TYPED.name);
  expect(field("subject").hasAttribute("autocomplete")).toBe(false);
  dom.window.dispatchEvent(new dom.window.Event("pageshow"));
  expect(field("subject").getAttribute("autocomplete")).toBe("off");
});

test("What the address asks for fills only the fields nobody wrote in", async () => {
  const page = (
    <parts.ContactForm
      fromAddress={
        <parts.ContactPrefill
          initialValues={getContactIntentPrefill("trip-like-this", "Bali")}
          intent="trip-like-this"
        />
      }
      initialValues={{ message: "", subject: "" }}
    />
  );
  const start = draw(page);
  field("message").value = TYPED.message;
  await start();
  expect(field("message").value).toBe(TYPED.message);
  expect(field("subject").value).toBe("Travel enquiry: Bali");
  expect(field("destination").value).toBe("Bali");
});

test.each([
  ["guest", "signin", ["email", "password"]],
  ["guest", "signup", ["name", "email", "password"]],
  ["employee", "signin", ["email", "password"]],
  ["vendor", "signin", ["email", "password"]],
])("Sign-in %s, %s, uses what was typed before the scripts", async (variantId, mode, names) => {
  const start = draw(<parts.AuthLogin initialMode={mode} variantId={variantId} />);
  const typed = { email: TYPED.email, name: TYPED.name, password: "a made-up secret" };
  for (const name of names) {
    field(name).value = typed[name];
  }
  await start();
  await send();
  expect(signIns).toHaveLength(1);
  expect(signIns[0]).toMatchObject(Object.fromEntries(names.map((name) => [name, typed[name]])));
  expect(field("password").value).toBe(typed.password);
  expect(dom.window.location.href).not.toContain("secret");
  expect(dom.window.localStorage).toHaveLength(0);
  expect(dom.window.sessionStorage).toHaveLength(0);
});

test("The list of sacred places follows a search typed before the scripts", async () => {
  const start = draw(<parts.Places />);
  document.querySelector('input[type="search"]').value = "Kashi Vishwanath";
  await start();
  expect(document.querySelector('search [role="status"]').textContent).toContain("1 place found");
  expect(document.querySelector('input[type="search"]').value).toBe("Kashi Vishwanath");
});

test.each([
  ["Contact", "form", () => <parts.ContactForm initialValues={{ message: "", subject: "" }} />],
  ["Sign-in", "form", () => <parts.AuthLogin variantId="guest" />],
  ["Places", "search", () => <parts.Places />],
])(
  "%s has a hidden line for an early press, which is gone once it is ready",
  async (_name, area, page) => {
    const start = draw(page());
    const lines = () => [...document.querySelectorAll("[data-early-press]")];
    expect(document.querySelectorAll(`${area} [role="status"] > [data-early-press]`)).toHaveLength(
      1
    );
    expect(lines().every(({ hidden }) => hidden)).toBe(true);
    // As the script of the page does it.
    for (const line of lines()) {
      line.hidden = false;
    }
    await start();
    expect(lines()).toEqual([]);
    expect(sent).toEqual([]);
    expect(signIns).toEqual([]);
  }
);

test.each([
  ["Contact", () => <parts.ContactForm initialValues={{ message: "", subject: "" }} />],
  ["Sign-in", () => <parts.AuthLogin variantId="guest" />],
])("%s sent before the scripts stays where it is, with nothing in the address", (_name, page) => {
  draw(page());
  // `PRIVATE_FORM`: held until its scripts answer, and even then its fields never go in the address.
  const form = document.querySelector("form");
  expect(form.getAttribute("method")).toBe("post");
  expect(form.getAttribute("action")).toBe(EARLY_FORM_PATH);
});
