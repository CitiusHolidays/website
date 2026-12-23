// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks stay close to their harness.
// biome-ignore-all lint/suspicious/useAwait: React act callbacks intentionally flush synchronously.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";

// The real stylesheet, with a mark in place of :active, which jsdom has no way to set.
const css = readFileSync("src/app/globals.css", "utf8")
  .replace('@import "tailwindcss";', "")
  .replaceAll(":active", "[data-down]");
const dom = new JSDOM(
  `<!doctype html><html><head><style>${css}</style></head><body></body></html>`,
  { pretendToBeVisual: true, url: "https://citiusholidays.com/portal" }
);
const noop = () => undefined;
const parts = {};
/** jsdom names a shadow nobody set like this; browsers say "none". */
const UNSET_SHADOW = "currentcolor none";
const REST = { boxShadow: "none", transform: "none" };
/** The press tint as the page itself computes it. */
let TINT;
let copied;
let view;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of [
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = dom.window.requestAnimationFrame;
  globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame;
  dom.window.matchMedia = (media) => ({
    addEventListener: noop,
    matches: false,
    media,
    removeEventListener: noop,
  });
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text) => {
        copied = text;
        return Promise.resolve();
      },
    },
  });
  TINT = computedShadow("inset 0 0 0 999px var(--portal-press)");
  // Base UI picks its layout effects when it loads, so the document has to exist first.
  Object.assign(
    parts,
    ...(await Promise.all([
      import("@/components/motion-ui/copy-button"),
      import("@/components/motion-ui/multi-state-button"),
      import("@/components/portal/PortalActionMenu"),
      import("@/components/portal/PortalPopover"),
      import("@/components/portal/PortalTabs"),
      import("@/components/portal/PortalTooltip"),
      import("@/components/portal/record/RecordDrawer"),
      import("@/components/ui/application-checkbox"),
      import("@/components/ui/application-select"),
    ]))
  );
});

beforeEach(() => {
  document.documentElement.dataset.portalInput = "pointer";
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  Reflect.deleteProperty(dom.window.HTMLElement.prototype, "getAnimations");
});

afterAll(() => dom.window.close());

/** What a shadow reads as once the portal's variables and colours are worked out. */
function computedShadow(value) {
  const probe = document.createElement("div");
  probe.className = "portal-shell";
  probe.style.boxShadow = value;
  document.body.append(probe);
  const { boxShadow } = getComputedStyle(probe);
  probe.remove();
  return boxShadow;
}

async function mount(element) {
  const container = document.createElement("div");
  container.className = "portal-shell";
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  view = {
    button: (name) =>
      [...document.querySelectorAll("button, a, [role=menuitem]")].find(
        (control) => (control.getAttribute("aria-label") ?? control.textContent).trim() === name
      ),
    container,
    render: (next) => act(async () => root.render(next)),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
  return view;
}

/** How a control looks while it is held down. */
function held(control, shows = control) {
  const chain = [];
  for (let node = control; node; node = node.parentElement) {
    node.setAttribute("data-down", "");
    chain.push(node);
  }
  const { boxShadow, transform } = getComputedStyle(shows);
  for (const node of chain) {
    node.removeAttribute("data-down");
  }
  return { boxShadow: boxShadow === UNSET_SHADOW ? "none" : boxShadow, transform };
}

const click = (control) =>
  act(async () => {
    control.click();
    await Promise.resolve();
  });

async function appears(find) {
  const found = find();
  if (found) {
    return found;
  }
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  return appears(find);
}

describe("A held control answers", () => {
  const SOLID = ["primary", "outline", "small", "danger"];
  const FLAT = ["toolbar-btn", "filter-chip", "stage-button", "record-icon-btn", "quiet-btn"];

  test("The tint is a real shadow", () => {
    expect(TINT).toContain("0px 0px 0px 999px inset");
  });

  test("Solid and outlined buttons shrink a little for a pointer and stay still for a key", async () => {
    await mount(
      SOLID.map((kind) => (
        <button className={`portal-${kind}-btn`} key={kind} type="button">
          {kind}
        </button>
      ))
    );
    for (const kind of SOLID) {
      expect(held(view.button(kind)).transform).toBe("scale(0.97)");
    }
    document.documentElement.dataset.portalInput = "key";
    for (const kind of SOLID) {
      expect(held(view.button(kind))).toEqual(REST);
    }
  });

  test("Every other control takes the tint for a pointer and nothing for a key", async () => {
    await mount(
      <>
        {FLAT.map((kind) => (
          <button className={`portal-${kind}`} key={kind} type="button">
            {kind}
          </button>
        ))}
        <a className="portal-nav-link" href="/portal/queries">
          Queries
        </a>
        <a href="/portal/activity">View all</a>
        <button type="button">Sort by name</button>
        <parts.PortalCopyButton value="PNR123" />
        <parts.PortalTabs
          ariaLabel="Views"
          items={[
            { id: "list", label: "List" },
            { id: "board", label: "Board" },
          ]}
          onValueChange={noop}
          value="list"
        >
          Rows
        </parts.PortalTabs>
        <parts.Select
          aria-label="Stage"
          onValueChange={noop}
          options={[{ label: "All", value: "" }]}
          value=""
        />
      </>
    );
    const controls = [...view.container.querySelectorAll("button, a")];
    expect(controls).toHaveLength(FLAT.length + 7);
    for (const control of controls) {
      expect([control.textContent, held(control)]).toEqual([
        control.textContent,
        { boxShadow: TINT, transform: "none" },
      ]);
    }
    document.documentElement.dataset.portalInput = "key";
    for (const control of controls) {
      expect([control.textContent, held(control)]).toEqual([control.textContent, REST]);
    }
  });

  test("A checkbox tints its box, not the space around it", async () => {
    await mount(<parts.Checkbox aria-label="Select" checked={false} />);
    const box = view.container.querySelector('[role="checkbox"]');
    expect(held(box, box.firstElementChild).boxShadow).toBe(TINT);
    expect(held(box)).toEqual(REST);
  });

  test("A disabled control does not answer", async () => {
    await mount(
      <>
        <button className="portal-toolbar-btn" disabled type="button">
          Filters
        </button>
        <button disabled type="button">
          Sort
        </button>
      </>
    );
    expect(held(view.button("Filters"))).toEqual(REST);
    expect(held(view.button("Sort"))).toEqual(REST);
  });

  test("Outside the Staff Workspace a plain button has no press", async () => {
    await mount(<button type="button">Continue</button>);
    view.container.className = "";
    expect(held(view.button("Continue"))).toEqual(REST);
  });

  test("With reduced motion a solid button is tinted instead", () => {
    const rules = [...document.styleSheets[0].cssRules]
      .filter((rule) => rule.conditionText === "(prefers-reduced-motion: reduce)")
      .flatMap((rule) => [...rule.cssRules]);
    const button = document.createElement("button");
    button.className = "portal-primary-btn";
    button.dataset.down = "";
    const shell = document.createElement("div");
    shell.className = "portal-shell";
    shell.append(button);
    document.body.append(shell);
    const answers = rules.filter((rule) => rule.selectorText && button.matches(rule.selectorText));
    shell.remove();
    expect(answers.map((rule) => rule.style.boxShadow).filter(Boolean)).toHaveLength(1);
  });
});

describe("Overlays", () => {
  function Overlay({ Kind }) {
    const [open, setOpen] = useState(false);
    return (
      <Kind
        aria-label="Filters"
        onOpenChange={setOpen}
        open={open}
        trigger={(props) => (
          <button {...props} type="button">
            Open
          </button>
        )}
      >
        <button type="button">First</button>
      </Kind>
    );
  }
  const popup = () =>
    document.querySelector('[role="dialog"][aria-label="Filters"], [role="menu"]');

  /** While it starts to open, Base UI itself holds the popup still with an inline `transition: none`. */
  const openedPopup = () => (popup()?.hasAttribute("data-starting-style") ? null : popup());

  for (const name of ["PortalPopover", "PortalActionMenu"]) {
    test(`${name}: the stylesheet moves it, and a key opens it with no movement`, async () => {
      await mount(<Overlay Kind={parts[name]} />);
      await click(view.button("Open"));
      const panel = await appears(openedPopup);
      expect([panel.style.opacity, panel.style.transform, panel.style.transition]).toEqual([
        "",
        "",
        "",
      ]);
      expect(getComputedStyle(panel).transition).toContain("transform");
      document.documentElement.dataset.portalInput = "key";
      expect(getComputedStyle(panel).transition).toBe("none");
      await act(async () =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
        )
      );
      await appears(() => !popup());
    });
  }

  test("After the first tooltip its neighbour opens at once", async () => {
    const { PortalTooltip, PortalTooltipGroup } = parts;
    await mount(
      <PortalTooltipGroup>
        {["One", "Two"].map((name) => (
          <PortalTooltip content={`About ${name}`} key={name}>
            <button type="button">{name}</button>
          </PortalTooltip>
        ))}
      </PortalTooltipGroup>
    );
    const tip = (name) => () =>
      [...document.querySelectorAll(".portal-tip")].find((node) => node.textContent === name);
    const point = (name, type) =>
      act(async () => {
        const init = { bubbles: true, pointerType: "mouse" };
        view.button(name).dispatchEvent(new PointerEvent(`pointer${type}`, init));
        view.button(name).dispatchEvent(new MouseEvent(`mouse${type}`, init));
        view
          .button(name)
          .dispatchEvent(new MouseEvent(type === "over" ? "mouseenter" : "mouseleave", init));
        view.button(name).dispatchEvent(new MouseEvent("mousemove", init));
      });
    await point("One", "over");
    expect(tip("About One")()).toBeUndefined();
    await appears(tip("About One"));
    await point("One", "out");
    await point("Two", "over");
    const second = await appears(tip("About Two"));
    expect(second.hasAttribute("data-instant")).toBe(true);
  });

  test("The drawer closes by mouse as ever after it was once closed by Escape", async () => {
    const drawer = () => document.querySelector('[data-testid="portal-record-drawer"]');
    // Its slide has not ended, so the closing drawer stays in the page.
    dom.window.HTMLElement.prototype.getAnimations = () => [{ finished: new Promise(noop) }];
    const popupRef = { current: null };
    let open = true;
    const element = () => (
      <parts.RecordDrawer
        finalFocus={() => null}
        onRequestClose={() => {
          open = false;
        }}
        open={open}
        popupRef={popupRef}
        titleId="title"
      >
        <h2 id="title">Query</h2>
      </parts.RecordDrawer>
    );
    await mount(element());
    await act(async () =>
      drawer().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }))
    );
    expect(open).toBe(false);
    await view.render(element());
    open = true;
    await view.render(element());
    open = false;
    await view.render(element());
    expect(drawer().hasAttribute("data-ending-style")).toBe(true);
    expect(getComputedStyle(drawer()).transition).toContain("transform");
    document.documentElement.dataset.portalInput = "key";
    expect(getComputedStyle(drawer()).transition).toBe("none");
  });
});

describe("Words and icons that change in place", () => {
  test("A save button holds room for every label and says only the one in use", async () => {
    const { MultiStateButton } = parts;
    const button = (state) => (
      <MultiStateButton savingLabel="Saving…" state={state}>
        Save
      </MultiStateButton>
    );
    await mount(button("idle"));
    const words = () => {
      const node = view.container.querySelector("button");
      const waiting = [...node.querySelectorAll("[data-label]")];
      return {
        room: [node.textContent, ...waiting.map((label) => label.dataset.label)].sort(),
        said: node.textContent,
      };
    };
    const room = ["Save", "Save", "Saved", "Saving…"];
    expect(words()).toEqual({ room, said: "Save" });
    await view.render(button("saving"));
    expect(words()).toEqual({ room, said: "Saving…" });
    await view.render(button("error"));
    expect(words()).toEqual({ room, said: "Save" });
  });

  test("Copy cross-fades two icons that are both there from the start", async () => {
    await mount(<parts.PortalCopyButton label="PNR123" value="PNR123" />);
    const icons = [...view.container.querySelectorAll("svg")];
    const hidden = () => icons.map((icon) => icon.classList.contains("opacity-0"));
    expect(hidden()).toEqual([false, true]);
    // Without this class the global reduced-motion rule turns the fade into a jump.
    expect(icons.every((icon) => icon.classList.contains("motion-reduce-spatial"))).toBe(true);
    await click(view.button("Copy PNR123"));
    expect(copied).toBe("PNR123");
    expect(hidden()).toEqual([true, false]);
    expect([...view.container.querySelectorAll("svg")]).toEqual(icons);
    expect(view.container.querySelector(".sr-only").textContent).toBe("Copied");
  });

  test("A toast under the finger has no transition to trail behind it", () => {
    // Toasts mount outside .portal-shell and read its variables from the root, as on a portal page.
    document.documentElement.dataset.portal = "";
    const area = document.createElement("div");
    area.className = "portal-toast-safe-area";
    const toast = document.createElement("div");
    toast.className = "portal-sonner-toast";
    toast.dataset.sonnerToast = "";
    area.append(toast);
    document.body.append(area);
    expect(getComputedStyle(toast).transition).toContain("transform");
    toast.dataset.swiping = "true";
    expect(getComputedStyle(toast).transition).toBe("none");
    area.remove();
    delete document.documentElement.dataset.portal;
  });
});
