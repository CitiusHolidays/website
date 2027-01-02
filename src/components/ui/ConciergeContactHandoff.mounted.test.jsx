import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";
import {
  buildConciergeHandoffPayload,
  buildSacredBharatHandoffPayload,
  CONCIERGE_HANDOFF_LAYOUT_SPRING,
  ConciergeContactHandoff,
  conciergeHandoffDisclosureMotion,
  SacredBharatContactHandoff,
} from "./ConciergeContactHandoff";

let createRoot;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/",
});
const originalFetch = globalThis.fetch;
const PRIVATE_STATE_PATTERN = /messages|progress|score|wishlist|private model/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Element = dom.window.Element;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  dom.window.matchMedia = () => ({
    addEventListener() {
      // Motion subscribes to preference changes; this fixture stays non-reduced.
    },
    matches: false,
    removeEventListener() {
      // Motion cleanup mirrors the inert fixture subscription above.
    },
  });
  globalThis.matchMedia = dom.window.matchMedia;
  globalThis.ResizeObserver = class {
    disconnect() {
      // The fixture does not emit resize records.
    }
    observe() {
      // The fixture does not emit resize records.
    }
    unobserve() {
      // The fixture does not emit resize records.
    }
  };
  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;
  ({ createRoot } = await import("react-dom/client"));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  dom.window.sessionStorage.clear();
  document.body.replaceChildren();
});
afterAll(() => dom.window.close());

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return { container, root };
}

describe("Concierge contact handoff", () => {
  test("Uses the exact productive layout spring and reduced-motion disclosure recipe", () => {
    expect(CONCIERGE_HANDOFF_LAYOUT_SPRING).toEqual({
      damping: 33.161_255_787_892_26,
      stiffness: 304.617_419_786_708_64,
      type: "spring",
    });
    expect(conciergeHandoffDisclosureMotion(false)).toEqual({
      animate: { opacity: 1, transform: "translateY(0)" },
      exit: { opacity: 0, transform: "translateY(-4px)" },
      initial: { opacity: 0, transform: "translateY(-4px)" },
      transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
    });
    expect(conciergeHandoffDisclosureMotion(true)).toEqual({
      animate: { opacity: 1, transform: "none" },
      exit: { opacity: 0, transform: "none" },
      initial: { opacity: 0, transform: "none" },
      transition: { duration: 0.18, ease: "linear" },
    });
  });

  test("Builds a bounded structured payload without conversation content", () => {
    const payload = buildConciergeHandoffPayload(
      {
        clientName: " Traveller ",
        consent: true,
        contactEmail: "TRAVELLER@EXAMPLE.COM ",
        contactMobile: "",
        destination: " Kerala ",
        paxCount: "2",
        travelStartDate: "2026-10-12",
      },
      123,
      ""
    );
    expect(payload).toEqual({
      clientName: "Traveller",
      consent: true,
      contactEmail: "traveller@example.com",
      destination: "Kerala",
      formLoadedAt: 123,
      paxCount: 2,
      source: "Citius Concierge",
      travelStartDate: "2026-10-12",
    });
    expect(JSON.stringify(payload)).not.toContain("transcript");
    expect(JSON.stringify(payload)).not.toContain("messages");
  });

  test("Builds a canonical Sacred Bharat payload without AI or progress state", () => {
    const payload = buildSacredBharatHandoffPayload(
      {
        clientName: " Yatri ",
        consent: true,
        contactEmail: "YATRI@EXAMPLE.COM ",
        contactMobile: "",
        destination: " Shiva Trail ",
        messages: ["private model output"],
        paxCount: "4",
        progress: { score: 900 },
        travelStartDate: "2026-11-01",
        wishlist: ["shiva-trail"],
      },
      456,
      "",
      { entryPoint: "trail", templeId: "kedarnath", trailSlug: "shiva-trail" }
    );
    expect(payload).toEqual({
      clientName: "Yatri",
      consent: true,
      contactEmail: "yatri@example.com",
      destination: "Shiva Trail",
      formLoadedAt: 456,
      paxCount: 4,
      sacredBharatContext: { entryPoint: "trail", trailSlug: "shiva-trail" },
      source: "Sacred Bharat",
      travelStartDate: "2026-11-01",
    });
    expect(JSON.stringify(payload)).not.toMatch(PRIVATE_STATE_PATTERN);
  });

  test("Requires explicit contact fields and affirmative consent in the mounted surface", async () => {
    const requests = [];
    globalThis.fetch = (_url, options) => {
      requests.push(JSON.parse(options.body));
      return { json: () => ({ accepted: true }), ok: true };
    };
    const view = await mount(<ConciergeContactHandoff />);
    const toggle = view.container.querySelector('button[aria-expanded="false"]');
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-controls")).toBe(view.container.querySelector("form").id);
    expect(view.container.textContent).toContain("Your Concierge conversation is not attached.");
    // Open, it lies over the whole talk and scrolls by itself; its place in the window stays as high as
    // the closed button, so nothing beside it moves.
    const place = view.container.querySelector("[inert] + div");
    expect(place.className).toContain("h-[2.625rem]");
    expect(place.firstElementChild.className).toContain("absolute inset-0");
    expect(place.firstElementChild.className).toContain("overflow-y-auto");

    const form = view.container.querySelector("form");
    await act(async () =>
      form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }))
    );
    expect(requests).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const name = view.container.querySelector('input[name="clientName"]');
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute("autocomplete")).toBe("name");
    expect(name.getAttribute("aria-describedby")).toBe("concierge-name-error");
    expect(view.container.querySelector('input[name="contactEmail"]').autocomplete).toBe("email");
    expect(view.container.querySelector('input[name="contactMobile"]').autocomplete).toBe("tel");
    expect(view.container.querySelector('[role="status"]').textContent).toContain(
      "Please correct the highlighted fields."
    );
    expect(view.container.querySelector('input[name="consent"][type="checkbox"]')).not.toBeNull();
    expect(view.container.querySelector("textarea")).toBeNull();

    await act(async () => view.root.unmount());
  });

  test.each([
    ["the Concierge", ConciergeContactHandoff, "Send contact request"],
    ["Sacred Bharat", SacredBharatContactHandoff, "Send planning request"],
  ])("The button of %s says what it sends", async (_place, Handoff, words) => {
    const context = { entryPoint: "journey_planner", templeId: "varanasi" };
    const view = await mount(<Handoff context={context} />);
    await act(async () => view.container.querySelector('button[aria-expanded="false"]').click());
    expect(view.container.querySelector('button[type="submit"]').textContent).toBe(words);
    await act(async () => view.root.unmount());
  });

  test("Retargets rapid disclosure changes while preserving form state and focus order", async () => {
    const view = await mount(<ConciergeContactHandoff />);
    let toggle = view.container.querySelector('button[aria-expanded="false"]');
    await act(async () => toggle.click());
    const name = view.container.querySelector('input[name="clientName"]');
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      "value"
    ).set;
    await act(() => {
      setter.call(name, "Traveller");
      name.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    expect(view.container.querySelector("form")).not.toBeNull();

    toggle = view.container.querySelector('button[aria-expanded="true"]');
    toggle.focus();
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const exitingForm = view.container.querySelector('[data-concierge-handoff-form=""]');
    expect(exitingForm === null || exitingForm.hasAttribute("inert")).toBe(true);
    expect(exitingForm === null || exitingForm.getAttribute("aria-hidden") === "true").toBe(true);
    expect(document.activeElement).toBe(toggle);

    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(view.container.querySelector('input[name="clientName"]').value).toBe("Traveller");
    expect(
      view.container.querySelector('[data-concierge-handoff-form=""]').hasAttribute("inert")
    ).toBe(false);

    await act(async () => view.root.unmount());
  });

  test("Uses one stable idempotency key for the durable request", async () => {
    const requests = [];
    globalThis.fetch = (_url, options) => {
      requests.push(options);
      return { json: () => ({ accepted: true }), ok: true };
    };
    const view = await mount(<ConciergeContactHandoff />);
    await act(async () => view.container.querySelector('button[aria-expanded="false"]').click());

    const setValue = (name, value) => {
      const input = view.container.querySelector(`[name="${name}"]`);
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value"
      ).set;
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    };
    await act(() => {
      setValue("clientName", "Traveller");
      setValue("contactEmail", "traveller@example.com");
      view.container.querySelector('input[name="consent"]').click();
    });
    await act(() => {
      view.container
        .querySelector("form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      view.container
        .querySelector("form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    });
    await until(() => view.container.textContent.includes("Request received"));

    expect(requests).toHaveLength(1);
    expect(requests[0].headers["Idempotency-Key"]).toBeTruthy();
    expect(view.container.querySelector('[role="status"]').textContent).toContain(
      "Request received"
    );

    await act(async () => view.root.unmount());
  });

  test("Rotates the Concierge idempotency key when a retry edits the request", async () => {
    const requests = [];
    globalThis.fetch = (_url, options) => {
      requests.push(options);
      return Promise.resolve(
        Response.json({ error: "Enquiry service is temporarily unavailable." }, { status: 503 })
      );
    };
    const view = await mount(<ConciergeContactHandoff />);
    await act(async () => view.container.querySelector('button[aria-expanded="false"]').click());

    const setValue = (name, value) => {
      const input = view.container.querySelector(`[name="${name}"]`);
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value"
      ).set;
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    };
    await act(() => {
      setValue("clientName", "Traveller");
      setValue("contactEmail", "old@example.com");
      view.container.querySelector('input[name="consent"]').click();
    });
    const submit = async (expectedRequests) => {
      await act(() => {
        view.container
          .querySelector("form")
          .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      await until(
        () =>
          requests.length === expectedRequests &&
          view.container.querySelector("form").getAttribute("aria-busy") === "false"
      );
    };
    await submit(1);
    await submit(2);
    expect(requests[1].headers["Idempotency-Key"]).toBe(requests[0].headers["Idempotency-Key"]);

    await act(() => setValue("contactEmail", "new@example.com"));
    await submit(3);
    expect(requests[2].headers["Idempotency-Key"]).not.toBe(requests[1].headers["Idempotency-Key"]);
    expect(JSON.parse(requests[2].body).contactEmail).toBe("new@example.com");

    await act(async () => view.root.unmount());
  });

  test("Keeps Sacred Bharat planning explicit and submits only after consent", async () => {
    const requests = [];
    globalThis.fetch = (_url, options) => {
      requests.push(JSON.parse(options.body));
      return { json: () => ({ accepted: true }), ok: true };
    };
    const view = await mount(
      <SacredBharatContactHandoff
        context={{ entryPoint: "journey_planner", templeId: "varanasi" }}
        triggerLabel="Plan this journey with Citius"
      />
    );
    expect(view.container.querySelector("form")).toBeNull();
    expect(view.container.textContent).toContain("Plan this journey with Citius");
    await act(async () => view.container.querySelector('button[aria-expanded="false"]').click());
    expect(view.container.textContent).toContain(
      "Your visits, points, and AI journey text are not attached."
    );
    expect(view.container.querySelector('input[name="destination"]').value).toBe(
      "Kashi Vishwanath Temple, Uttar Pradesh"
    );

    const setValue = (name, value) => {
      const input = view.container.querySelector(`[name="${name}"]`);
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value"
      ).set;
      setter.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    };
    await act(() => {
      setValue("clientName", "Yatri");
      setValue("contactEmail", "yatri@example.com");
      view.container.querySelector('input[name="consent"]').click();
    });
    await act(() => {
      view.container
        .querySelector("form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    });
    await until(() => view.container.textContent.includes("Planning request received"));

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      sacredBharatContext: {
        entryPoint: "journey_planner",
        templeId: "kashi-vishwanath",
      },
      source: "Sacred Bharat",
    });
    expect(requests[0]).not.toHaveProperty("notes");
    expect(view.container.textContent).toContain("Planning request received");
    await act(async () => view.root.unmount());
  });

  test("Reuses the Sacred Bharat UUID across a failed reload retry", async () => {
    const requests = [];
    const privateFailure = "provider secret-value escaped";
    globalThis.fetch = (_url, options) => {
      requests.push(options);
      return { json: () => ({ error: privateFailure }), ok: false, status: 502 };
    };
    const context = { entryPoint: "trail", trailSlug: "shiva-trail" };

    async function enterAndSubmit(view) {
      await act(async () => view.container.querySelector('button[aria-expanded="false"]').click());
      const setValue = (name, value) => {
        const input = view.container.querySelector(`[name="${name}"]`);
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          "value"
        ).set;
        setter.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      };
      await act(() => {
        setValue("clientName", "Yatri");
        setValue("contactEmail", "yatri@example.com");
        view.container.querySelector('input[name="consent"]').click();
      });
      await act(() => {
        view.container
          .querySelector("form")
          .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
      });
      await until(() => view.container.textContent.includes("Your details are still here"));
    }

    const first = await mount(<SacredBharatContactHandoff context={context} />);
    await enterAndSubmit(first);
    expect(first.container.querySelector('[role="status"]').textContent).toContain(
      "Your details are still here"
    );
    expect(first.container.querySelector('[role="status"]').textContent).not.toContain(
      privateFailure
    );
    const replayRecord = dom.window.sessionStorage.getItem(
      "citius:sacred-intent:v1:trail:shiva-trail"
    );
    expect(replayRecord).not.toContain("Yatri");
    expect(replayRecord).not.toContain("yatri@example.com");
    expect(JSON.parse(replayRecord).fingerprint).toMatch(SHA256_PATTERN);
    await act(async () => first.root.unmount());
    first.container.remove();

    const reloaded = await mount(<SacredBharatContactHandoff context={context} />);
    await enterAndSubmit(reloaded);

    expect(requests).toHaveLength(2);
    expect(requests[1].headers["Idempotency-Key"]).toBe(requests[0].headers["Idempotency-Key"]);
    await act(async () => reloaded.root.unmount());
  });
});

describe("The Concierge form filled in from the talk", () => {
  const said = (...texts) =>
    texts.map((text, index) => ({
      id: `user-${index}`,
      parts: [{ id: `text-${index}`, text, type: "text" }],
      role: "user",
    }));
  const answer = (text) => ({
    id: text,
    parts: [{ id: "a", text, type: "text" }],
    role: "assistant",
  });
  const show = async (messages) => {
    const requests = [];
    globalThis.fetch = (...request) => {
      requests.push(request);
      return { json: () => ({ accepted: true }), ok: true };
    };
    const view = await mount(<ConciergeContactHandoff messages={messages} />);
    const toggle = view.container.querySelector("button[aria-expanded]");
    return {
      ...view,
      field: (name) => view.container.querySelector(`[name="${name}"]`),
      press: () => act(async () => toggle.click()),
      requests,
      talkGoesOn: (next) =>
        act(async () => view.root.render(<ConciergeContactHandoff messages={next} />)),
      toggle,
      type: (name, value) =>
        act(() => {
          const input = view.container.querySelector(`[name="${name}"]`);
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
            input,
            value
          );
          input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        }),
      words: () => view.container.querySelector('[aria-live="polite"]:not([role])').textContent,
    };
  };

  test("Opens with the visitor's own trip, says so once, and sends nothing by itself", async () => {
    const form = await show([
      ...said("We are 4 people and want to visit Kerala from 12 March 2090"),
      answer("Kerala is lovely. You could also look at Goa or Bali."),
    ]);
    expect(form.words()).toBe("");
    form.toggle.focus();
    await form.press();
    expect(form.field("destination").value).toBe("Kerala");
    expect(form.field("paxCount").value).toBe("4");
    expect(form.field("travelStartDate").value).toBe("2090-03-12");
    expect(form.field("consent").checked).toBe(false);
    expect(form.field("clientName").value).toBe("");
    expect(form.words()).toBe("Trip filled in from your chat. Change anything.");
    expect(form.container.querySelector("form [aria-hidden]").textContent).toBe(form.words());
    expect(document.activeElement).toBe(form.toggle);
    expect(form.requests).toEqual([]);
    await act(async () => form.root.unmount());
  });

  test("Never writes over what the visitor typed or cleared, also when the talk goes on", async () => {
    const first = said("We want to visit Kerala, 4 people");
    const form = await show(first);
    await form.press();
    await form.type("destination", "Munnar only");
    await form.type("paxCount", "");
    await form.press();
    await form.talkGoesOn([...first, ...said("We travel on 12 March 2090")]);
    await form.press();
    expect(form.field("destination").value).toBe("Munnar only");
    expect(form.field("paxCount").value).toBe("");
    expect(form.field("travelStartDate").value).toBe("2090-03-12");
    await act(async () => form.root.unmount());
  });

  test("Takes back a trip the visitor changed their mind about, when the form opens again", async () => {
    const first = said("We want to visit Kerala");
    const form = await show(first);
    await form.press();
    await form.talkGoesOn([...first, ...said("Let's do Bali instead")]);
    expect(form.field("destination").value).toBe("Kerala");
    await form.press();
    await form.press();
    expect(form.field("destination").value).toBe("");
    expect(form.words()).toBe("");
    await act(async () => form.root.unmount());
  });

  test("Forgets the trip when the conversation is cleared, also when a new one begins", async () => {
    const form = await show(said("We want to visit Kerala"));
    await form.press();
    await form.talkGoesOn([]);
    expect(form.field("destination").value).toBe("");
    expect(form.words()).toBe("");
    await form.talkGoesOn(said("Hello again"));
    expect(form.field("destination").value).toBe("");
    expect(form.words()).toBe("");
    await act(async () => form.root.unmount());
  });

  test("Is the empty form of before when the talk names no trip", async () => {
    const form = await show(said("Somewhere quiet, not Bali"));
    await form.press();
    for (const name of ["destination", "paxCount", "travelStartDate"]) {
      expect(form.field(name).value).toBe("");
    }
    expect(form.container.textContent).not.toContain("from your chat");
    await act(async () => form.root.unmount());
  });

  test("Sends the same fields as before, and is empty after that", async () => {
    const form = await show(said("We are 4 people and want to visit Kerala from 12 March 2090"));
    await form.press();
    await form.type("clientName", "Traveller");
    await form.type("contactMobile", "+91 98000 00000");
    await act(async () => form.field("consent").click());
    await act(async () =>
      form.container
        .querySelector("form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }))
    );
    await until(() => form.container.textContent.includes("Request received"));
    const { formLoadedAt, ...body } = JSON.parse(form.requests[0][1].body);
    expect(formLoadedAt).toBeGreaterThan(0);
    expect(body).toEqual({
      clientName: "Traveller",
      consent: true,
      contactMobile: "+91 98000 00000",
      destination: "Kerala",
      paxCount: 4,
      source: "Citius Concierge",
      travelStartDate: "2090-03-12",
    });
    expect(form.field("destination").value).toBe("");
    expect(form.words()).toBe("");
    await act(async () => form.root.unmount());
  });

  test("Holds the talk still only while it is open, also after the window was closed over it", async () => {
    const view = await mount(<div />);
    const showWindow = (isOpen) =>
      act(async () =>
        view.root.render(
          isOpen ? (
            <ConciergeContactHandoff messages={said("We want to visit Kerala")}>
              <p id="talk">The talk</p>
            </ConciergeContactHandoff>
          ) : (
            <div />
          )
        )
      );
    const isHeld = () => document.getElementById("talk").closest("[inert]") !== null;
    const press = () =>
      act(async () => view.container.querySelector("button[aria-expanded]").click());
    await showWindow(true);
    expect(isHeld()).toBe(false);
    await press();
    expect(isHeld()).toBe(true);
    await showWindow(false);
    await showWindow(true);
    expect(isHeld()).toBe(false);
    expect(view.container.querySelector("form")).toBeNull();
    await press();
    await press();
    expect(isHeld()).toBe(false);
    await act(async () => view.root.unmount());
  });

  test("Stays as it is while the talk goes on behind it", async () => {
    const form = await show(said("We want to visit Kerala"));
    await form.press();
    const before = form.container.innerHTML;
    await form.talkGoesOn([...said("We want to visit Kerala"), answer("Kerala, or Goa and Bali.")]);
    expect(form.container.innerHTML).toBe(before);
    await act(async () => form.root.unmount());
  });
});
