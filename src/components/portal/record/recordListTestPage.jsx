import { mock } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useState, useSyncExternalStore } from "react";
import { canAccessPage, getPermissionsForRoles } from "@/lib/portal/permissions";
import { queriesFrom } from "../../../../test-helpers/queriesFrom";

/** A real list page with its record drawer, over a made-up server. For the recordLists tests. */

const noop = () => undefined;
const EMPTY_PAGE = { loadMore: noop, results: [], status: "Exhausted" };
const READINESS = {
  tables: { jobCards: true, proposals: true, queries: true, travellers: true },
};
const DOM_GLOBALS = [
  "window",
  "document",
  "history",
  "HTMLElement",
  "HTMLInputElement",
  "SVGElement",
  "Element",
  "Node",
  "CustomEvent",
  "Event",
  "FocusEvent",
  "KeyboardEvent",
  "MouseEvent",
  "MutationObserver",
];

/** `pages` answers paginated reads and `reads` single ones, by function name. "loading" is a first page on its way, and a whole answer stands for a list with more to load. */
export const server = { calls: [], onCall: noop, pages: {}, reads: {} };

/** The addresses an action asked for: a stored file to show, or a link such as a drafted email. */
export const requested = { addresses: [] };

let dom;
/** False draws the phone cards and the full-screen drawer. */
let wide = true;

export function openTestBrowser() {
  dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "https://citius.test/portal",
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of DOM_GLOBALS) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  // JSDOM has no layout: a list is there twice, as a table and as cards, and one of them is hidden.
  dom.window.Element.prototype.getClientRects = function getClientRects() {
    const hidden = this.dataset?.recordOpener && Boolean(this.closest("table")) !== wide;
    return this.isConnected && !hidden ? [{}] : [];
  };
  window.addEventListener("citius:document-preview", ({ detail }) =>
    requested.addresses.push(detail.sourceUrl)
  );
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (link) {
      event.preventDefault();
      requested.addresses.push(link.getAttribute("href"));
    }
  });
  window.matchMedia = (media) => ({
    addEventListener: noop,
    addListener: noop,
    matches: wide ? String(media).includes("1024px") : String(media).includes("767.98px"),
    media,
    removeEventListener: noop,
    removeListener: noop,
  });
  globalThis.matchMedia = window.matchMedia;
  // The question before Delete is held for two seconds; the length of the hold is not what these tests are about.
  mock.module("@/lib/portal/destructiveSafetyPolicy", () => ({
    DESTRUCTIVE_HOLD_EASING: "linear",
    DESTRUCTIVE_HOLD_SECONDS: 0.02,
  }));
  mock.module("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
    useSearchParams: () => new URLSearchParams(window.location.search),
  }));
  const send = (reference) => async (args) => {
    const name = getFunctionName(reference);
    server.calls.push({ args, name });
    return await server.onCall(name, args);
  };
  const useQuery = (reference, args) => {
    if (args === "skip") {
      return;
    }
    const name = getFunctionName(reference);
    return name === "crm/listSearch:getReadiness" ? READINESS : server.reads[name]?.(args);
  };
  mock.module("convex/react", () => ({
    useAction: send,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: send,
    usePaginatedQuery: (reference, args) => {
      const results = args === "skip" ? undefined : server.pages[getFunctionName(reference)];
      if (results === "loading") {
        return { ...EMPTY_PAGE, status: "LoadingFirstPage" };
      }
      if (results?.status) {
        return results;
      }
      return results ? { ...EMPTY_PAGE, results } : EMPTY_PAGE;
    },
    useQueries: queriesFrom(useQuery),
    useQuery,
  }));
}

export function closeTestBrowser() {
  mock.restore();
  dom.window.close();
}

/** Counts the tests that had the page. */
let turn = 0;
/** The step on its way, if any. */
let running = Promise.resolve();

/**
 * Waits for work, for the test that has the page now. A test that ran out of time is not stopped by the
 * runner: its body would go on, on the page of the next test. Here it gets no further than this wait.
 */
export async function inTurn(work) {
  const own = turn;
  try {
    return await work();
  } finally {
    if (own !== turn) {
      await new Promise(noop);
    }
  }
}

/** One step on the page. Two of React's `act` at once would stop every later draw, so the last is kept. */
function takeStep(work) {
  const step = (async () => await act(work))();
  running = step.catch(noop);
  return step;
}

const acted = (work) => inTurn(() => takeStep(work));

export const settle = (ms = 15) =>
  acted(async () => new Promise((resolve) => setTimeout(resolve, ms)));

export async function until(seen, tries = 200) {
  const found = seen();
  if (found || tries === 0) {
    return found;
  }
  await settle(10);
  return until(seen, tries - 1);
}

/** Runs one step after another: the page is one shared screen. */
export function inOrder(items, step) {
  return items.reduce((before, item) => before.then(() => step(item)), Promise.resolve());
}

const nameOf = (element) =>
  (element.getAttribute("aria-label") ?? element.textContent).replace(/\s+/g, " ").trim();

const named = (name, scope) =>
  [...scope.querySelectorAll("button, [role='menuitem']")].find((item) => nameOf(item) === name);

export async function press(key) {
  await acted(async () =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key })
    )
  );
  await settle();
}

export async function click(element) {
  element.focus?.();
  await acted(async () => element.click());
  await settle();
}

const menuItems = () => [...document.querySelectorAll("[role='menuitem']")];

/**
 * Opens a menu and waits until it holds the focus. Before that a key still goes to what lies under it, and Escape
 * closes the drawer instead: a fast machine gets there in time to press it.
 */
async function openMenu(trigger) {
  await acted(() => {
    trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  });
  await until(() => menuItems().length > 0 && document.activeElement?.closest("[role='menu']"));
}

/** Opens a More menu, reads what can be pressed in it, and closes it again. */
async function menuNames(trigger) {
  if (!trigger) {
    return [];
  }
  await openMenu(trigger);
  const names = menuItems()
    .filter((item) => item.getAttribute("aria-disabled") !== "true")
    .map(nameOf);
  await press("Escape");
  await until(() => menuItems().length === 0);
  return names;
}

const currentSearch = () => window.location.search;

let unmount = noop;
export const closePage = () => inTurn(() => unmount());

/** For afterEach: ends the test's turn, lets the step on its way finish, and takes its page away. */
export async function endPage() {
  turn += 1;
  await running;
  await unmount();
}

/** What a list needs from its page, for a page that is not one of the workspace's views. */
const ownPageWorkspace = (access, view) => ({
  allowed: canAccessPage(access, view),
  form: null,
  // Such a page gets each row as the server cut it for this person, so what it holds may be shown.
  has: () => true,
  modal: null,
});

/** `ownPage` loads a page that brings its own list and drawer; the others are the workspace's `view`. */
export async function openListPage({
  access: login,
  ownPage,
  phone = false,
  roles,
  search = "",
  view,
  path,
}) {
  wide = !phone;
  window.history.replaceState(null, "", `${path}${search}`);
  server.calls = [];
  requested.addresses = [];
  const [
    { createRoot },
    { PortalAccessProvider },
    { PortalConfirmProvider },
    { PortalToastProvider },
    { usePortalWorkspaceState },
    { preloadPortalView },
    { renderPortalRoute },
    { RecordDrawerProvider },
    { subscribeRecordLink },
    { getPortalRouteDefinition },
  ] = await inTurn(() =>
    Promise.all([
      import("react-dom/client"),
      import("@/components/portal/PortalAccessContext"),
      import("@/components/portal/PortalConfirmDialog"),
      import("@/components/portal/PortalToast"),
      import("@/components/portal/usePortalWorkspaceState"),
      import("@/components/portal/workspace/portalLazyViews"),
      import("@/components/portal/workspace/portalRouteLifecycle"),
      import("./RecordDrawerProvider"),
      import("@/lib/portal/recordLink"),
      import("@/lib/portal/portalRouteManifest"),
      // Loaded late by the drawer; here it is ready, as it is once a page has been quiet.
      import("./recordKinds"),
    ])
  );
  const OwnPage = ownPage && (await inTurn(ownPage)).default;
  if (!OwnPage) {
    await inTurn(() => preloadPortalView(getPortalRouteDefinition(view).component));
  }
  const access = { allowed: true, permissions: getPermissionsForRoles(roles), roles, ...login };
  const page = {};
  function PageOfItsOwn() {
    const [, redraw] = useState(0);
    page.redraw = () => redraw((count) => count + 1);
    page.workspace = ownPageWorkspace(access, view);
    return page.workspace.allowed ? <OwnPage /> : null;
  }
  function WorkspacePage() {
    const address = useSyncExternalStore(subscribeRecordLink, currentSearch);
    const [, redraw] = useState(0);
    const workspace = usePortalWorkspaceState(view, new URLSearchParams(address));
    page.redraw = () => redraw((count) => count + 1);
    page.workspace = workspace.record;
    return (
      <RecordDrawerProvider workspace={workspace.record}>
        {workspace.record.allowed ? renderPortalRoute(workspace.route) : null}
      </RecordDrawerProvider>
    );
  }
  const main = document.createElement("main");
  document.body.append(main);
  const root = createRoot(main);
  unmount = async () => {
    unmount = noop;
    await takeStep(async () => root.unmount());
    main.remove();
  };
  await acted(async () =>
    root.render(
      <PortalAccessProvider access={access}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            {OwnPage ? <PageOfItsOwn /> : <WorkspacePage />}
          </PortalConfirmProvider>
        </PortalToastProvider>
      </PortalAccessProvider>
    )
  );
  await settle();
  const drawer = () => document.querySelector('[data-testid="portal-record-drawer"]');
  return Object.assign(page, {
    button: (name, scope = document) => named(name, scope),
    drawer,
    heading: () => drawer()?.querySelector("h2")?.textContent,
    main,
    opener: (id) =>
      [...main.querySelectorAll(`[data-record-opener="${id}"]`)].find(
        (opener) => opener.getClientRects().length > 0
      ),
  });
}

/** Turns on every column the page's Columns menu offers, as a person would. */
export async function showEveryColumn(page) {
  await click(page.button("Columns", page.main));
  const boxes = () => [...document.querySelectorAll('[role="checkbox"][aria-label$=" column"]')];
  const next = () => boxes().find((box) => box.getAttribute("aria-checked") === "false");
  const turnOn = async (left) => {
    const box = next();
    if (box && left > 0) {
      await click(box);
      await turnOn(left - 1);
    }
  };
  await turnOn(40);
  await press("Escape");
}

const squash = (text) => text.replace(/\s+/g, " ").trim();

/** The whole value beside a short text, which a screen reader reads instead of it. */
const isWholeOf = (whole, short) =>
  Boolean(
    whole?.matches(".sr-only") &&
      short?.matches("[aria-hidden]") &&
      short.title === whole.textContent
  );

/**
 * The separate pieces of text a cell says, without words meant only for screen readers. A shortened
 * text counts as the whole value it stands for.
 */
function piecesOf(element) {
  const walker = document.createTreeWalker(element, dom.window.NodeFilter.SHOW_TEXT);
  const pieces = [];
  while (walker.nextNode()) {
    const { currentNode } = walker;
    const text = squash(currentNode.textContent);
    const hidden = currentNode.parentElement.closest(".sr-only");
    const short = currentNode.parentElement.closest("[aria-hidden]");
    const said = hidden
      ? isWholeOf(hidden, hidden.previousElementSibling)
      : !isWholeOf(short?.nextElementSibling, short);
    if (text && text !== "-" && said) {
      pieces.push(text);
    }
  }
  return pieces;
}

/** A row as the table shows it: each column's name and what its cell says. */
export function rowFacts(page, id) {
  const row = page.opener(id).closest("tr");
  const labels = [...row.closest("table").querySelectorAll("thead th")].map((head) =>
    squash(head.textContent)
  );
  return [...row.children]
    .map((cell, index) => ({ cell, label: labels[index] }))
    .filter(({ cell, label }) => label && cell.dataset.kind !== "action")
    .map(({ cell, label }) => ({ label, pieces: piecesOf(cell) }));
}

const isMore = (button) => nameOf(button).startsWith("More actions");

function rowButtons(page, id) {
  const cell = page.opener(id).closest("tr").querySelector('td[data-kind="action"]');
  return [...(cell?.querySelectorAll("button") ?? [])].filter(
    (button) => !button.closest('[data-slot="mobile-query-actions"]')
  );
}

function drawerButtons(page) {
  const main = page.drawer().querySelector('[data-testid="portal-record-main-action"]');
  const more = [...page.drawer().querySelectorAll("header button")].find(isMore);
  return [main, more].filter(Boolean);
}

async function actionNames(buttons) {
  const more = await menuNames(buttons.find(isMore));
  return [...buttons.filter((button) => !isMore(button)).map(nameOf), ...more];
}

/** What this person may do in the row: its buttons, and the ones under More. */
export const rowActions = (page, id) => actionNames(rowButtons(page, id));
export const drawerActions = (page) => actionNames(drawerButtons(page));

/** The words of a dialog the page opened itself, such as the passport upload. */
export function openedDialog(page) {
  const dialog = [...document.querySelectorAll('[role="dialog"]')].find(
    (candidate) => candidate !== page.drawer() && !candidate.contains(page.drawer())
  );
  return dialog ? squash(dialog.textContent) : null;
}

/** Runs an action that is a button of its own or sits under More, and answers the question before it. */
async function runAction(buttons, name) {
  const button = buttons.find((candidate) => nameOf(candidate) === name);
  if (button) {
    await click(button);
  } else {
    await openMenu(buttons.find(isMore));
    await click(menuItems().find((item) => nameOf(item) === name));
  }
  await settle(30);
  const question = document.querySelector('[data-testid="portal-confirm-dialog"]');
  const asked = question && squash(question.textContent);
  const hold = question?.querySelector('[data-testid="portal-confirm-hold"]');
  if (hold) {
    await acted(() =>
      hold.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }))
    );
    await until(() => server.calls.length > 0);
    await settle(30);
  }
  return asked ?? null;
}

export const runRowAction = (page, id, name) => runAction(rowButtons(page, id), name);
export const runDrawerAction = (page, name) => runAction(drawerButtons(page), name);

export function drawerFacts(page) {
  return Object.fromEntries(
    [...page.drawer().querySelectorAll("dt")].map((term) => [
      squash(term.textContent),
      squash(term.nextElementSibling.textContent),
    ])
  );
}

export const drawerText = (page) => squash(page.drawer().textContent);
