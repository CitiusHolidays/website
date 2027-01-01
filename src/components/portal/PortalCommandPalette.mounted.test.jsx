// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks stay close to their harness.
// biome-ignore-all lint/suspicious/useAwait: React act callbacks intentionally flush synchronously.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { Activity, act, useEffect } from "react";
import { lateCode } from "@/lib/portal/lateCode";

let createRoot;
let PortalAccessProvider;
let PortalCommandPaletteRoot;
let PortalConfirmProvider;
let PortalNavigationPalette;
let PortalPanel;
let openLayer;
let isPanelInFront;
let usePortalConfirm;

const nothing = () => undefined;
const refuse = mock(() => false);
const PANEL_LAYER = /z-\[(\d+)\]/;

const pushed = [];
mock.module("next/navigation", () => ({
  usePathname: () => "/portal/travel-schedule",
  useRouter: () => ({ push: (href) => pushed.push(href) }),
}));

// The palette's late code: loaded like on a quiet page, or held back by a test.
const windows = { ...(await import("@/components/portal/commandWindows")) };
let late = windows.commandPalette;
mock.module("@/components/portal/commandWindows", () => ({
  ...windows,
  commandPalette: {
    ahead: () => late.ahead(),
    load: () => late.load(),
    need: () => late.need(),
    read: () => late.read(),
    subscribe: (onChange) => late.subscribe(onChange),
  },
}));

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});
const DESKTOP_QUERY_PATTERN = /min-width:\s*1024px/;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.HTMLInputElement = dom.window.HTMLInputElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.Event = dom.window.Event;
  globalThis.InputEvent = dom.window.InputEvent;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.ResizeObserver = class ResizeObserver {
    disconnect() {
      // Intentional JSDOM observer stub.
    }
    observe() {
      // Intentional JSDOM observer stub.
    }
    unobserve() {
      // Intentional JSDOM observer stub.
    }
  };
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;
  dom.window.HTMLElement.prototype.scrollIntoView = () => undefined;
  const matchMedia = (query) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    dispatchEvent: () => false,
    matches: DESKTOP_QUERY_PATTERN.test(String(query)),
    media: String(query),
    onchange: null,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  });
  dom.window.matchMedia = matchMedia;
  globalThis.matchMedia = matchMedia;
  const client = await import("react-dom/client");
  createRoot = (container) => {
    const root = client.createRoot(container);
    roots.add(root);
    return root;
  };
  ({ PortalCommandPaletteRoot } = await import("./PortalCommandPalette.js"));
  ({ PortalConfirmProvider, usePortalConfirm } = await import("./PortalConfirmDialog"));
  ({ PortalPanel } = await import("./PortalPanel"));
  ({ isPanelInFront, openLayer } = await import("@/lib/portal/pageLeave"));
  ({ PortalAccessProvider } = await import("./PortalAccessContext"));
  ({ default: PortalNavigationPalette } = await import("./PortalNavigationPalette"));
});

/** What a test drew goes with it, also when it failed: a search left open would answer for the next. */
const roots = new Set();
afterEach(async () => {
  await act(async () => {
    for (const root of roots) {
      root.unmount();
    }
  });
  roots.clear();
  document.body.replaceChildren();
});
afterAll(() => dom.window.close());

function buildWorkspace(overrides = {}) {
  return {
    applySavedView: mock(() => undefined),
    clearAllFilters: mock(() => undefined),
    filtersActive: true,
    has: (permission) => permission === "manage:queries",
    meta: { title: "Dashboard" },
    navGroups: [
      {
        items: [{ href: "/portal/queries", iconName: "Navigation", label: "Queries" }],
        label: "Sales",
      },
    ],
    navShortcuts: {
      queries: [{ href: "/portal/queries?open=query&id=q1", id: "q1", label: "Q-1" }],
    },
    openModal: mock(() => undefined),
    pathname: "/portal",
    savedViews: [{ id: "sv1", name: "My jobs", pathname: "/portal/job-cards", view: "job-cards" }],
    ...overrides,
  };
}

function Harness({ onSaveView = mock(() => undefined), workspace = buildWorkspace() }) {
  return (
    <PortalConfirmProvider>
      <PortalCommandPaletteRoot onSaveView={onSaveView} workspace={workspace}>
        <button type="button">Page button</button>
      </PortalCommandPaletteRoot>
    </PortalConfirmProvider>
  );
}

// Waits for the state a test needs, so a busy machine takes longer instead of failing.
async function until(condition, tries = 200) {
  if (condition()) {
    return;
  }
  if (tries === 0) {
    throw new Error("The expected state never came");
  }
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  await until(condition, tries - 1);
}

const palette = () => document.querySelector('[role="dialog"]');
/** What Enter runs: the command the text box points at, which is also the one drawn as marked. */
const marked = () => {
  const option = document.querySelector('[role="option"][aria-selected="true"]');
  const id = document.querySelector('[role="combobox"]')?.getAttribute("aria-activedescendant");
  return option?.id === id ? option : null;
};
const groupNames = (dialog) =>
  [...dialog.querySelectorAll('[role="group"]')].map(
    (group) => document.getElementById(group.getAttribute("aria-labelledby")).textContent
  );
const paletteReady = () => {
  const input = document.querySelector('[role="combobox"]');
  return (
    input !== null &&
    document.activeElement === input &&
    document.documentElement.hasAttribute("data-base-ui-scroll-locked") &&
    marked() !== null
  );
};
const selected = (label) => () => marked()?.textContent.includes(label) === true;
const closedOnto = (element) => () => palette() === null && document.activeElement === element;

async function pressShortcut(modifier = { metaKey: true }) {
  await act(async () =>
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "k", ...modifier }))
  );
}

async function enterSearch(input, value) {
  await act(async () => {
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    valueSetter?.call(input, value);
    input.dispatchEvent(
      new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" })
    );
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("PortalCommandPalette", () => {
  test("Preserves the established main-content frame, geometry, groups, and listbox structure", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness />));
    const trigger = container.querySelector("button");
    trigger.focus();
    await pressShortcut();
    await until(paletteReady);

    const viewport = document.querySelector(".portal-command-overlay");
    const backdrop = viewport.querySelector(".portal-command-backdrop");
    const panel = viewport.querySelector(".portal-command-panel");
    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog.querySelector('[role="combobox"]');

    const name = document.getElementById(dialog.getAttribute("aria-labelledby"));
    expect(name.textContent).toBe("Command palette");
    expect(input.getAttribute("aria-label")).toBe("Search portal commands");
    expect(input.getAttribute("aria-controls")).toBe(dialog.querySelector('[role="listbox"]').id);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.className).toContain("max-w-xl");
    expect(dialog.className).toContain("portal-command-surface");
    expect(document.activeElement).toBe(input);
    expect(container.getAttribute("aria-hidden")).toBe("true");
    expect(document.body.style.overflowY).toBe("hidden");
    expect(document.documentElement.hasAttribute("data-base-ui-scroll-locked")).toBe(true);
    expect(viewport.style.position).toBe("fixed");
    expect(viewport.style.left).toBe("256px");
    expect(viewport.style.top).toBe("68px");
    expect(viewport.style.bottom).toBe("0px");
    expect(viewport.style.width).toBe("calc(100vw - 256px)");
    expect(viewport.style.zIndex).toBe("85");
    expect(backdrop.style.position).toBe("absolute");
    expect(backdrop.style.inset).toBe("0px");
    expect(backdrop.style.pointerEvents).toBe("auto");
    expect(panel.style.position).toBe("fixed");
    expect(panel.style.left).toBe("256px");
    expect(panel.style.paddingInline).toBe("0.75rem");
    expect(panel.style.top).toBe("calc(calc(var(--portal-chrome-height) + 4.5rem) + 0.75rem)");
    expect(panel.style.width).toBe("calc(100vw - 256px)");
    expect(panel.style.zIndex).toBe("85");
    expect(groupNames(dialog)).toEqual(["Navigate", "Create", "Recent", "Saved views", "Actions"]);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Opens over a side panel, and gives the focus and the text back on Escape", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <PortalConfirmProvider>
          <PortalCommandPaletteRoot onSaveView={nothing} workspace={buildWorkspace()}>
            <PortalPanel allowClose={refuse} onClose={refuse} open triggerless={false}>
              <input aria-label="Name" defaultValue="Kashmir" />
            </PortalPanel>
          </PortalCommandPaletteRoot>
        </PortalConfirmProvider>
      )
    );
    refuse.mockClear();
    const field = () => document.querySelector('[aria-label="Name"]');
    await until(field);
    await act(async () => field().focus());
    await pressShortcut();
    await until(() => marked() !== null);
    const search = marked().closest(".portal-command-overlay");
    const [, panelLayer] = PANEL_LAYER.exec(field().closest(".fixed").className);
    expect(Number(search.style.zIndex)).toBeGreaterThan(Number(panelLayer));
    // Also over the panel's own first line, which would otherwise take a press.
    expect(search.style.top).toBe("0px");

    await act(async () =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
      )
    );
    await until(() => !document.querySelector(".portal-command-surface"));
    await until(() => document.activeElement === field());
    expect(field().value).toBe("Kashmir");
    expect(refuse).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    container.remove();
  });

  /** A page with a side panel that a test opens when it wants to, and its one field. */
  async function pageWithPanel(isOpen) {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const draw = (open) =>
      act(async () =>
        root.render(
          <PortalConfirmProvider>
            <PortalCommandPaletteRoot onSaveView={nothing} workspace={buildWorkspace()}>
              <PortalPanel allowClose={refuse} onClose={refuse} open={open} triggerless={false}>
                <input aria-label="Name" />
              </PortalPanel>
            </PortalCommandPaletteRoot>
          </PortalConfirmProvider>
        )
      );
    await draw(isOpen);
    refuse.mockClear();
    return { draw, field: () => document.querySelector('[aria-label="Name"]') };
  }
  const searchBox = () => document.querySelector('[aria-label="Search portal commands"]');
  const pressEscape = () =>
    act(async () =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
      )
    );

  test("Keeps the focus when the panel under it takes its first field late", async () => {
    const { field } = await pageWithPanel(true);
    await until(field);
    // Opened with the focus on nothing, as when the panel has not taken it yet.
    await act(async () => document.activeElement.blur());
    await pressShortcut();
    await until(searchBox);
    await act(async () => field().focus());
    expect(document.activeElement).toBe(searchBox());

    await pressEscape();
    // The field that wanted it has it now, and the search leaves the panel alone.
    await until(() => !searchBox() && document.activeElement === field());
    expect(document.activeElement).toBe(field());
    expect(refuse).not.toHaveBeenCalled();
  });

  test("Stays in front of a panel that opens after it, and Escape closes only the search", async () => {
    const { draw, field } = await pageWithPanel(false);
    await pressShortcut();
    await until(searchBox);
    await draw(true);
    await until(field);
    await until(() => document.activeElement === searchBox());

    await pressEscape();
    await until(() => !searchBox());
    expect(field()).not.toBeNull();
    expect(refuse).not.toHaveBeenCalled();
  });

  test("Is closed when its page was left and is shown again", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const draw = (mode) =>
      act(async () =>
        root.render(
          <Activity mode={mode}>
            <Harness />
          </Activity>
        )
      );
    await draw("visible");
    await pressShortcut();
    await until(searchBox);
    await draw("hidden");
    await draw("visible");
    await until(() => !searchBox());
    expect(isPanelInFront()).toBe(true);
    await pressShortcut();
    await until(() => document.activeElement === searchBox() && searchBox() !== null);
  });

  test("Stays closed behind a question and a file preview, which would hide it", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let ask;
    function Asker() {
      const { confirm } = usePortalConfirm();
      useEffect(() => {
        ask = confirm;
      });
      return null;
    }
    await act(async () =>
      root.render(
        <PortalConfirmProvider>
          <PortalCommandPaletteRoot onSaveView={nothing} workspace={buildWorkspace()}>
            <Asker />
          </PortalCommandPaletteRoot>
        </PortalConfirmProvider>
      )
    );
    const search = () => document.querySelector(".portal-command-surface");
    const preview = openLayer({ back: null });
    await pressShortcut();
    expect(search()).toBeNull();
    preview.remove();

    await act(async () => {
      ask({ message: "It is not saved.", title: "Discard changes?" });
    });
    await until(() => document.querySelector('[role="alertdialog"]'));
    await pressShortcut();
    expect(search()).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  test("Opens a result within the app, or in a new tab when asked for one", async () => {
    const workspace = buildWorkspace();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness workspace={workspace} />));
    container.querySelector("button").focus();
    const tabs = [];
    const { open } = dom.window;
    dom.window.open = (href, target) => tabs.push([href, target]);
    const pick = async (label, type, init) => {
      await pressShortcut();
      await until(paletteReady);
      const option = [...document.querySelectorAll('[role="option"]')].find((item) =>
        item.textContent.includes(label)
      );
      await act(async () =>
        option.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }))
      );
      await until(() => !palette());
    };
    const recent = "/portal/queries?open=query&id=q1";

    pushed.length = 0;
    await pick("Q-1", "click");
    expect(pushed).toEqual([recent]);
    await pick("Q-1", "click", { ctrlKey: true });
    await pick("Q-1", "auxclick", { button: 1 });
    expect(pushed).toEqual([recent]);
    expect(tabs).toEqual([
      [recent, "_blank"],
      [recent, "_blank"],
    ]);
    // A saved view of another page goes there, and leaves the filters of this one alone.
    await pick("My jobs", "click");
    expect(pushed).toEqual([recent, "/portal/job-cards"]);
    expect(workspace.applySavedView).not.toHaveBeenCalled();

    dom.window.open = open;
    await act(async () => root.unmount());
    container.remove();
  });

  test("Offers to clear the filters only while one is set", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const offered = () =>
      [...document.querySelectorAll('[role="option"]')].some((item) =>
        item.textContent.includes("Clear filters")
      );

    await act(async () =>
      root.render(<Harness workspace={buildWorkspace({ filtersActive: false })} />)
    );
    container.querySelector("button").focus();
    await pressShortcut();
    await until(paletteReady);
    expect(offered()).toBe(false);

    await act(async () => root.render(<Harness workspace={buildWorkspace()} />));
    expect(offered()).toBe(true);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Moves with the arrow keys and runs the marked command on Enter", async () => {
    const workspace = buildWorkspace();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness workspace={workspace} />));
    const trigger = container.querySelector("button");
    trigger.focus();
    await pressShortcut();
    await until(paletteReady);

    const input = document.querySelector('[role="combobox"]');
    expect(marked().textContent).toContain("Queries");
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }))
    );
    await until(selected("New query"));
    expect(marked().textContent).toContain("New query");
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))
    );
    await until(closedOnto(trigger));

    expect(workspace.openModal).toHaveBeenCalledWith("query");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Filters as you type, runs the first match on Enter, and restores focus", async () => {
    const workspace = buildWorkspace();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness workspace={workspace} />));
    const trigger = container.querySelector("button");
    trigger.focus();
    await pressShortcut();
    await until(paletteReady);

    const input = document.querySelector('[role="combobox"]');
    await enterSearch(input, "New query");
    await until(
      () => document.querySelectorAll('[role="option"]').length === 1 && selected("New query")()
    );
    expect(
      [...document.querySelectorAll('[role="option"]')].map((item) => item.textContent)
    ).toEqual([expect.stringContaining("New query")]);

    await act(async () =>
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))
    );
    await until(closedOnto(trigger));
    expect(workspace.openModal).toHaveBeenCalledWith("query");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Shows the stable empty state and delegates Escape dismissal to Base UI", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness />));
    const trigger = container.querySelector("button");
    trigger.focus();
    await pressShortcut();
    await until(paletteReady);

    const input = document.querySelector('[role="combobox"]');
    await enterSearch(input, "nothing-matches-this");
    await until(() => palette().textContent.includes("No matching commands"));
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);

    await act(async () =>
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }))
    );
    await until(closedOnto(trigger));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Toggles instantly with the platform shortcut and restores the prior focus origin", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness />));
    const trigger = container.querySelector("button");
    trigger.focus();
    await pressShortcut();
    await until(paletteReady);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(document.activeElement).toBe(document.querySelector('[role="combobox"]'));

    await pressShortcut();
    await until(closedOnto(trigger));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await pressShortcut({ ctrlKey: true });
    await until(paletteReady);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    await pressShortcut({ ctrlKey: true });
    await until(closedOnto(trigger));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Offers only navigation on pages outside the workspace, including the photo booth", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const access = {
      allowed: true,
      eventPhotoBooth: { canManage: true },
      permissions: ["view:dashboard"],
      roles: ["Sales"],
    };

    await act(async () =>
      root.render(
        <PortalAccessProvider access={access}>
          <PortalConfirmProvider>
            <PortalNavigationPalette>
              <button type="button">Page button</button>
            </PortalNavigationPalette>
          </PortalConfirmProvider>
        </PortalAccessProvider>
      )
    );
    const trigger = container.querySelector("button");
    trigger.focus();
    await pressShortcut();
    await until(paletteReady);

    const dialog = document.querySelector('[role="dialog"]');
    expect(groupNames(dialog)).toEqual(["Navigate"]);
    const labels = [...dialog.querySelectorAll('[role="option"]')].map((item) => item.textContent);
    expect(labels).toContainEqual(expect.stringContaining("Event Photo Booth"));
    expect(labels).not.toContainEqual(expect.stringContaining("Clear filters"));

    await act(async () => root.unmount());
    container.remove();
  });
});

const box = () => document.querySelector('[role="combobox"]');
const press = (key, init = {}) =>
  act(async () =>
    box().dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...init })
    )
  );

/** Holds the results' code back, as on a page that has only just opened. */
function holdLateCode() {
  const answers = [];
  late = lateCode(() => new Promise((resolve, reject) => answers.push({ reject, resolve })));
  return {
    arrive: () =>
      act(async () => {
        answers.at(-1).resolve(await windows.commandPalette.load());
      }),
    asked: () => answers.length,
    fail: () => act(async () => answers.at(-1).reject(new Error("offline"))),
  };
}

describe("PortalCommandPalette before its results' code is there", () => {
  let container;
  let held;
  let root;
  let trigger;
  let workspace;

  beforeEach(async () => {
    held = holdLateCode();
    workspace = buildWorkspace();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<Harness workspace={workspace} />));
    trigger = container.querySelector("button");
    trigger.focus();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    late = windows.commandPalette;
  });

  test("Opens inside the press with the focus in the text box, also when nothing had it", async () => {
    trigger.blur();
    // Outside act React keeps its own times: what it draws before the next task is there for the next key.
    globalThis.IS_REACT_ACT_ENVIRONMENT = false;
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "k", metaKey: true }));
    await Promise.resolve();
    const beforeTheNextKey = document.activeElement?.getAttribute("role");
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    expect(beforeTheNextKey).toBe("combobox");
    expect(palette().textContent).toContain("Loading…");
    expect(palette().textContent).not.toContain("No matching commands");
    expect(palette().querySelector('[role="listbox"]').getAttribute("aria-busy")).toBe("true");
    expect(held.asked()).toBe(1);
  });

  test("Keeps the text box, what was typed, the caret and the focus when the results come", async () => {
    await pressShortcut();
    const before = box();
    await enterSearch(before, "New qery");
    before.setSelectionRange(5, 5);
    const blurred = mock(() => undefined);
    before.addEventListener("blur", blurred);
    await held.arrive();
    expect(box()).toBe(before);
    expect(before.value).toBe("New qery");
    expect(before.selectionStart).toBe(5);
    expect(document.activeElement).toBe(before);
    expect(blurred).not.toHaveBeenCalled();
    expect(palette().textContent).toContain("No matching commands");
    await enterSearch(before, "New query");
    await until(selected("New query"));
  });

  test("Keeps the height it waited with when the results come, until the next letter", async () => {
    const waitsTall = () => palette().querySelector('[role="listbox"]').classList.contains("h-128");
    await pressShortcut();
    await enterSearch(box(), "New qery");
    expect(waitsTall()).toBe(true);
    await held.arrive();
    expect(waitsTall()).toBe(true);
    await enterSearch(box(), "New query");
    expect(waitsTall()).toBe(false);
  });

  test("Is one dialog throughout, and the wait is not a second announcement", async () => {
    await pressShortcut();
    const dialog = palette();
    expect(dialog.querySelectorAll('[role="status"], [role="alert"], [aria-live]')).toHaveLength(0);
    await held.arrive();
    expect(palette()).toBe(dialog);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(marked().textContent).toContain("Queries");
  });

  test("Enter pressed early runs the first result of what was typed, once", async () => {
    await pressShortcut();
    await enterSearch(box(), "New query");
    await press("Enter");
    await press("Enter");
    expect(workspace.openModal).not.toHaveBeenCalled();
    await held.arrive();
    await until(closedOnto(trigger));
    expect(workspace.openModal).toHaveBeenCalledTimes(1);
    expect(workspace.openModal).toHaveBeenCalledWith("query");
  });

  test("Typing on, or nothing typed, drops an early Enter", async () => {
    await pressShortcut();
    await press("Enter");
    await enterSearch(box(), "New");
    await press("Enter");
    await enterSearch(box(), "New query");
    await held.arrive();
    expect(palette()).not.toBeNull();
    expect(workspace.openModal).not.toHaveBeenCalled();
  });

  test("Closing drops an early Enter", async () => {
    await pressShortcut();
    await enterSearch(box(), "New query");
    await press("Enter");
    await press("Escape");
    await until(closedOnto(trigger));
    await held.arrive();
    expect(workspace.openModal).not.toHaveBeenCalled();
    expect(palette()).toBeNull();
  });

  test("Enter that ends a word under composition is the word's, not the search's", async () => {
    await pressShortcut();
    await enterSearch(box(), "New query");
    await press("Enter", { isComposing: true });
    await held.arrive();
    expect(workspace.openModal).not.toHaveBeenCalled();
    expect(palette()).not.toBeNull();
  });

  test("Escape, the shortcut and a press outside close it and give the focus back", async () => {
    await pressShortcut();
    await press("Escape");
    await until(closedOnto(trigger));
    await pressShortcut();
    await enterSearch(box(), "query");
    await pressShortcut();
    await until(closedOnto(trigger));
    await pressShortcut();
    expect(box().value).toBe("");
    await act(async () => {
      const backdrop = document.querySelector(".portal-command-backdrop");
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        backdrop.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
    });
    await until(closedOnto(trigger));
  });

  test("A failed download says so in the window, keeps the text, and can be tried again", async () => {
    await pressShortcut();
    await enterSearch(box(), "New query");
    await press("Enter");
    await held.fail();
    const alert = palette().querySelector('[role="alert"]');
    expect(alert.textContent).toContain("Search could not be loaded");
    expect(document.activeElement).toBe(box());
    const retry = alert.querySelector("button");
    expect(retry.textContent).toBe("Try again");
    await act(async () => {
      retry.focus();
      retry.click();
    });
    expect(document.activeElement).toBe(box());
    expect(box().value).toBe("New query");
    expect(palette().textContent).toContain("Loading…");
    await held.arrive();
    await until(selected("New query"));
    expect(workspace.openModal).not.toHaveBeenCalled();
  });

  test("After a release it offers the page anew", async () => {
    const { fetch } = globalThis;
    globalThis.fetch = async () => new Response(null, { status: 200 });
    try {
      await pressShortcut();
      await enterSearch(box(), "New query");
      await held.fail();
      await act(async () => palette().querySelector('[role="alert"] button').click());
      await held.fail();
      await until(() => palette().querySelector('[role="alert"]') !== null);
      expect(palette().textContent).toContain("Citius Connect was updated");
      expect(palette().querySelector('[role="alert"] button').textContent).toBe("Reload page");
      expect(box().value).toBe("New query");
    } finally {
      globalThis.fetch = fetch;
    }
  });
});

test("Keys and the pointer move through the commands as before", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Harness />));
  container.querySelector("button").focus();
  await pressShortcut();
  await until(paletteReady);
  // Navigate: Queries. Create: New query. Recent: Q-1. Saved views: My jobs. Actions: Clear, Save.
  const steps = [
    ["End", {}, "Save current view"],
    ["ArrowDown", {}, "Save current view"],
    ["ArrowUp", { altKey: true }, "My jobs"],
    ["Home", {}, "Queries"],
    ["ArrowUp", {}, "Queries"],
    ["ArrowDown", { altKey: true }, "New query"],
    ["n", { ctrlKey: true }, "Q-1"],
    ["p", { ctrlKey: true }, "New query"],
    ["ArrowDown", { metaKey: true }, "Save current view"],
    ["ArrowUp", { metaKey: true }, "Queries"],
  ];
  for (const [key, init, label] of steps) {
    // biome-ignore lint/performance/noAwaitInLoops: each key starts from where the last one ended.
    await press(key, init);
    expect(`${key}: ${marked()?.textContent}`).toContain(`${key}: ${label}`);
  }
  const jobs = [...document.querySelectorAll('[role="option"]')].find((option) =>
    option.textContent.includes("My jobs")
  );
  await act(async () => jobs.dispatchEvent(new PointerEvent("pointermove", { bubbles: true })));
  expect(marked()).toBe(jobs);
  await enterSearch(box(), "q");
  expect(marked().textContent).toContain("Queries");
  await act(async () => root.unmount());
  container.remove();
});
