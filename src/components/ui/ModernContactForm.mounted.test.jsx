import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { getContactIntentPrefill } from "@/lib/public/contactIntent";

let createRoot;
let ModernContactForm;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/contact?intent=pilgrimage-callback",
});
const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Element = dom.window.Element;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.SVGElement = dom.window.SVGElement;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.FocusEvent = dom.window.FocusEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;
  ({ createRoot } = await import("react-dom/client"));
  ({ default: ModernContactForm } = await import("./ModernContactForm"));
});

afterAll(() => dom.window.close());

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalSetTimeout;
  document.body.replaceChildren();
});

function setInputValue(input, value) {
  const prototype =
    input instanceof dom.window.HTMLTextAreaElement
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, value);
  input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}

describe("Mounted contact intent", () => {
  test("Protects submitted values during sends and retries, including a previous recovery timer", async () => {
    const recoveryTimers = [];
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay === 3000) {
        recoveryTimers.push(callback);
        return 0;
      }
      return originalSetTimeout(callback, delay, ...args);
    };
    let finish;
    globalThis.fetch = mock(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(() => root.render(<ModernContactForm initialValues={{ destination: "Kyoto" }} />));
    await act(() => {
      setInputValue(container.querySelector('input[name="name"]'), "Avery Rao");
      setInputValue(container.querySelector('input[name="email"]'), "avery@example.invalid");
      setInputValue(container.querySelector('input[name="subject"]'), "Kyoto enquiry");
      setInputValue(container.querySelector('textarea[name="message"]'), "Please contact me.");
      container.querySelector('input[name="consent"]').click();
    });
    const submit = () =>
      container
        .querySelector("form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      submit();
      submit();
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    for (const field of container.querySelectorAll("input, textarea")) {
      expect(field.disabled).toBe(true);
    }
    expect(container.querySelector("form").getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      finish(Response.json({ error: "Temporary outage" }, { status: 503 }));
      await Promise.resolve();
    });
    expect(container.querySelector('textarea[name="message"]').value).toBe("Please contact me.");
    expect(container.querySelector('input[name="destination"]').value).toBe("Kyoto");
    for (const field of container.querySelectorAll("input, textarea")) {
      expect(field.disabled).toBe(false);
    }
    await act(() => {
      submit();
      submit();
    });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    await act(() => recoveryTimers[0]());
    for (const field of container.querySelectorAll("input, textarea")) {
      expect(field.disabled).toBe(true);
    }
    expect(container.querySelector("form").getAttribute("aria-busy")).toBe("true");
    const [first, second] = globalThis.fetch.mock.calls;
    expect(first[0]).toBe("/api/inbound-intents");
    expect(second[0]).toBe("/api/inbound-intents");
    expect(second[1].headers["Idempotency-Key"]).toBe(first[1].headers["Idempotency-Key"]);
    expect(JSON.parse(second[1].body)).toEqual(JSON.parse(first[1].body));
    expect(JSON.parse(first[1].body)).toMatchObject({
      clientName: "Avery Rao",
      consent: true,
      contactEmail: "avery@example.invalid",
      destination: "Kyoto",
      notes: "Subject: Kyoto enquiry\n\nPlease contact me.",
      source: "Website",
    });
    await act(async () => {
      finish(Response.json({ accepted: true }, { status: 201 }));
      await Promise.resolve();
    });
    expect(container.querySelector('textarea[name="message"]').value).toBe("");
    expect(container.querySelector('input[name="consent"]').checked).toBe(false);
    expect(container.querySelector('[role="status"]').textContent).toContain(
      "Your enquiry was received"
    );
    await act(() => root.unmount());
  });

  test("Intent values are visible in the existing form and remain editable", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(() =>
      root.render(
        <ModernContactForm
          initialValues={{
            message: "Please contact me about a Citius pilgrimage programme.",
            subject: "Pilgrimage callback request",
          }}
        />
      )
    );

    const subject = container.querySelector('input[name="subject"]');
    const message = container.querySelector('textarea[name="message"]');
    expect(subject?.value).toBe("Pilgrimage callback request");
    expect(message?.value).toBe("Please contact me about a Citius pilgrimage programme.");

    const valueSetter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      "value"
    ).set;
    await act(() => {
      valueSetter.call(subject, "Edited pilgrimage request");
      subject.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    expect(subject.value).toBe("Edited pilgrimage request");

    await act(() => root.unmount());
    container.remove();
  });

  test("Labels retarget one transform channel across focus, value, and textarea states", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ModernContactForm />));

    const name = container.querySelector('input[name="name"]');
    const nameLabel = container.querySelector('label[for="name"]');
    const message = container.querySelector('textarea[name="message"]');
    const messageLabel = container.querySelector('label[for="message"]');
    // The label looks at the field after it, so it is right before the scripts are there too. Where it
    // then stands is looked at in a real browser by e2e/public/earlyTyping.spec.ts.
    const RAISED = ":is(:focus,:not(:placeholder-shown))";
    const isRaised = (label) =>
      label.className.includes(`has-[+${RAISED}]:`) && label.matches(`:has(+ ${RAISED})`);
    expect(name.placeholder).toBe(" ");
    expect(nameLabel.getAttribute("style")).toBeNull();
    expect(isRaised(nameLabel)).toBe(false);
    expect(nameLabel.className).toContain("transition-[color,transform]");
    expect(nameLabel.className).toContain("duration-[160ms]");
    expect(isRaised(messageLabel)).toBe(false);

    await act(async () => name.focus());
    expect(isRaised(nameLabel)).toBe(true);
    const valueSetter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      "value"
    ).set;
    await act(() => {
      valueSetter.call(name, "A traveller");
      name.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      name.blur();
    });
    expect(isRaised(nameLabel)).toBe(true);

    await act(async () => message.focus());
    expect(isRaised(messageLabel)).toBe(true);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Focuses and describes the first invalid field and announces one correction summary", async () => {
    globalThis.fetch = mock(() => Promise.reject(new Error("must not submit invalid form")));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ModernContactForm />));

    await act(async () => {
      container
        .querySelector("form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const name = container.querySelector('input[name="name"]');
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBe("name-error");
    // On a phone the longer errors take two lines, and the sign before them kept no width of its own.
    const signs = [...container.querySelectorAll('[id$="-error"] svg')];
    expect(signs.length).toBeGreaterThan(1);
    expect(signs.filter((sign) => !sign.classList.contains("shrink-0"))).toEqual([]);
    expect(container.querySelector('[role="status"]').textContent).toBe(
      "Please correct the highlighted fields."
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();

    await act(async () => root.unmount());
  });

  test("Creates one consented Website intent with a stable idempotency key before success", async () => {
    const calls = [];
    globalThis.fetch = mock((url, options) => {
      calls.push({ options, url });
      return Promise.resolve(Response.json({ accepted: true }, { status: 201 }));
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ModernContactForm />));

    await act(() => {
      setInputValue(container.querySelector('input[name="name"]'), "A Traveller");
      setInputValue(container.querySelector('input[name="email"]'), "traveller@example.com");
      setInputValue(container.querySelector('input[name="subject"]'), "Kerala journey");
      setInputValue(container.querySelector('textarea[name="message"]'), "Please contact me.");
      container.querySelector('input[name="consent"]').click();
    });
    await act(async () => {
      container
        .querySelector("form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      container
        .querySelector("form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/inbound-intents");
    const body = JSON.parse(calls[0].options.body);
    expect(body).toMatchObject({
      clientName: "A Traveller",
      consent: true,
      contactEmail: "traveller@example.com",
      notes: "Subject: Kerala journey\n\nPlease contact me.",
      source: "Website",
    });
    expect(calls[0].options.headers["Idempotency-Key"]).toMatch(UUID_PATTERN);
    expect(container.querySelector('[role="status"]').textContent).toContain(
      "Your enquiry was received"
    );

    await act(async () => root.unmount());
  });

  test("Keeps the success message until the person chooses to send another enquiry", async () => {
    const timers = [];
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay > 0) {
        timers.push(callback);
        return 0;
      }
      return originalSetTimeout(callback, delay, ...args);
    };
    globalThis.fetch = mock(() =>
      Promise.resolve(Response.json({ accepted: true }, { status: 201 }))
    );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ModernContactForm />));
    await act(() => {
      setInputValue(container.querySelector('input[name="name"]'), "A Traveller");
      setInputValue(container.querySelector('input[name="email"]'), "traveller@example.com");
      setInputValue(container.querySelector('input[name="subject"]'), "Kerala journey");
      setInputValue(container.querySelector('textarea[name="message"]'), "Please contact me.");
      container.querySelector('input[name="consent"]').click();
    });
    await act(async () => {
      container
        .querySelector("form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(() => {
      for (const timer of timers.splice(0)) {
        timer();
      }
    });

    const heading = container.querySelector("h3");
    expect(heading.textContent).toBe("Thank you, your enquiry is with us");
    expect(document.activeElement).toBe(heading);
    expect(container.querySelector("form").hidden).toBe(true);
    // The site's own colours, not the framework's green.
    const panel = heading.closest(".rounded-2xl");
    expect(panel.className).toContain("public-green");
    expect(panel.outerHTML).not.toContain("emerald");

    const another = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Send another enquiry"
    );
    await act(async () => {
      another.click();
      await new Promise((resolve) => originalSetTimeout(resolve, 0));
    });
    expect(container.querySelector("h3")).toBeNull();
    expect(container.querySelector("form").hidden).toBe(false);
    expect(container.querySelector('input[name="name"]').value).toBe("");
    expect(container.querySelector('[role="status"]').textContent).toBe("");

    await act(async () => root.unmount());
  });

  test("Preserves the enquiry and retry identity after a recoverable gateway failure", async () => {
    const calls = [];
    globalThis.fetch = mock((_url, options) => {
      calls.push(options);
      return Promise.resolve(
        Response.json({ error: "Enquiry service is temporarily unavailable." }, { status: 503 })
      );
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ModernContactForm />));

    await act(() => {
      setInputValue(container.querySelector('input[name="name"]'), "A Traveller");
      setInputValue(container.querySelector('input[name="email"]'), "traveller@example.com");
      setInputValue(container.querySelector('input[name="subject"]'), "Kerala journey");
      setInputValue(container.querySelector('textarea[name="message"]'), "Please contact me.");
      container.querySelector('input[name="consent"]').click();
    });
    const submit = async () => {
      await act(async () => {
        container
          .querySelector("form")
          .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
        await Promise.resolve();
        await Promise.resolve();
      });
    };
    await submit();

    expect(container.querySelector('input[name="name"]').value).toBe("A Traveller");
    expect(container.querySelector('textarea[name="message"]').value).toBe("Please contact me.");
    expect(container.querySelector('[role="status"]').textContent).toContain(
      "temporarily unavailable"
    );
    await submit();
    expect(calls).toHaveLength(2);
    expect(calls[1].headers["Idempotency-Key"]).toBe(calls[0].headers["Idempotency-Key"]);

    await act(async () => root.unmount());
  });

  test("Issues a fresh idempotency key when a retry edits the enquiry", async () => {
    const calls = [];
    globalThis.fetch = mock((_url, options) => {
      calls.push(options);
      return Promise.resolve(
        Response.json({ error: "Enquiry service is temporarily unavailable." }, { status: 503 })
      );
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ModernContactForm />));

    await act(() => {
      setInputValue(container.querySelector('input[name="name"]'), "A Traveller");
      setInputValue(container.querySelector('input[name="email"]'), "old@example.com");
      setInputValue(container.querySelector('input[name="subject"]'), "Kerala journey");
      setInputValue(container.querySelector('textarea[name="message"]'), "Please contact me.");
      container.querySelector('input[name="consent"]').click();
    });
    const submit = async () => {
      await act(async () => {
        container
          .querySelector("form")
          .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
        await Promise.resolve();
        await Promise.resolve();
      });
    };
    await submit();
    expect(calls).toHaveLength(1);

    await submit();
    expect(calls).toHaveLength(2);
    expect(calls[1].headers["Idempotency-Key"]).toBe(calls[0].headers["Idempotency-Key"]);

    await act(() => {
      setInputValue(container.querySelector('input[name="email"]'), "new@example.com");
    });
    await submit();
    expect(calls).toHaveLength(3);
    expect(calls[2].headers["Idempotency-Key"]).not.toBe(calls[1].headers["Idempotency-Key"]);
    expect(JSON.parse(calls[2].body)).toMatchObject({ contactEmail: "new@example.com" });

    await act(async () => root.unmount());
    container.remove();
  });

  test("Does not render an arbitrary enquiry error body", async () => {
    const privateFailure = "gateway secret-value escaped";
    globalThis.fetch = mock(() =>
      Promise.resolve(Response.json({ error: privateFailure }, { status: 502 }))
    );
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<ModernContactForm />));

    await act(() => {
      setInputValue(container.querySelector('input[name="name"]'), "A Traveller");
      setInputValue(container.querySelector('input[name="email"]'), "traveller@example.com");
      setInputValue(container.querySelector('input[name="subject"]'), "Kerala journey");
      setInputValue(container.querySelector('textarea[name="message"]'), "Please contact me.");
      container.querySelector('input[name="consent"]').click();
    });
    await act(async () => {
      container
        .querySelector("form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    const status = container.querySelector('[role="status"]').textContent;
    expect(status).toContain("Your details are still here");
    expect(status).not.toContain(privateFailure);
    expect(container.querySelector("button[type=submit]").textContent).toContain(
      "Try sending again"
    );

    await act(async () => root.unmount());
  });
});

test("Photo Booth destination stays editable and creates no lead before explicit consented submit", async () => {
  const calls = [];
  globalThis.fetch = mock((url, options) => {
    calls.push({ options, url });
    return Promise.resolve(Response.json({ accepted: true }, { status: 201 }));
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(() =>
    root.render(
      <ModernContactForm
        initialValues={{
          destination: "Paris",
          message: "Please plan my Paris trip.",
          subject: "Travel enquiry: Paris",
        }}
      />
    )
  );
  expect(container.querySelector('input[name="destination"]').value).toBe("Paris");
  expect(container.querySelector('input[name="consent"]').checked).toBe(false);
  expect(calls).toHaveLength(0);
  await act(() => {
    setInputValue(container.querySelector('input[name="destination"]'), "Bali");
    setInputValue(container.querySelector('input[name="name"]'), "A Traveller");
    setInputValue(container.querySelector('input[name="email"]'), "traveller@example.com");
  });
  await act(() =>
    container
      .querySelector("form")
      .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
  );
  expect(calls).toHaveLength(0);
  await act(() => {
    container.querySelector('input[name="consent"]').click();
  });
  await act(async () => {
    container
      .querySelector("form")
      .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("/api/inbound-intents");
  const payload = JSON.parse(calls[0].options.body);
  expect(payload).toMatchObject({ consent: true, destination: "Bali", source: "Website" });
  expect(Object.keys(payload).sort()).toEqual([
    "clientName",
    "company",
    "consent",
    "contactEmail",
    "destination",
    "formLoadedAt",
    "notes",
    "source",
  ]);
  await act(() => root.unmount());
});

test.each(["trip-like-this", "event-photo-booth"])(
  "%s: the subject and the message follow the place until the visitor edits them",
  async (intent) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(() =>
      root.render(
        <ModernContactForm
          initialValues={getContactIntentPrefill(intent, "Bali")}
          intent={intent}
        />
      )
    );
    const field = (name) => container.querySelector(`[name="${name}"]`);
    const change = (name, value) => act(() => setInputValue(field(name), value));
    await change("destination", "Goa");
    expect(field("subject").value).toBe("Travel enquiry: Goa");
    expect(field("message").value).toBe(getContactIntentPrefill(intent, "Goa").message);
    // Typed letter by letter, the place may be empty for a moment.
    await change("destination", "");
    await change("destination", "Kerala");
    expect(field("subject").value).toBe("Travel enquiry: Kerala");

    await change("subject", "Honeymoon in May");
    await change("destination", "Japan");
    expect(field("subject").value).toBe("Honeymoon in May");
    expect(field("message").value).toContain("Japan");
    await act(() => root.unmount());
    container.remove();
  }
);
