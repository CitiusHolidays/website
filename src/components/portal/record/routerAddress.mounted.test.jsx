import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import {
  act,
  startTransition,
  useEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { until } from "@/components/portal/portalTestWaits";

/**
 * Links pressed on the page they lead to. The router here changes the address as Next's does (its
 * HistoryUpdater): the page draws first, in a transition, then `pushState` runs in an insertion effect,
 * and `popstate` never fires. Nothing draws the drawer again by hand.
 */
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/finance",
});
const noop = () => undefined;
/** For what leads to another page; none of these tests goes there. */
const NO_ROUTER = { replace: noop };
const LISTED = ["i-1", "i-2"];
const JOB_CARDS = [{ id: "job-1" }];
const { pushState: originalPush, replaceState: originalReplace } = dom.window.History.prototype;
let unmount = noop;
/** Next takes in the page's own writes in a transition, which can end late. Set, it waits for `release`. */
const router = { late: null };
/** Every record the drawer has shown, in order. "" is closed. */
const shownRecords = [];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "history",
    "HTMLElement",
    "HTMLInputElement",
    "SVGElement",
    "Element",
    "Node",
    "Event",
    "FocusEvent",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  window.matchMedia = (media) => ({
    addEventListener: noop,
    matches: String(media).includes("1024px"),
    media,
    removeEventListener: noop,
  });
  globalThis.matchMedia = window.matchMedia;
});

beforeEach(() => {
  router.late = null;
  shownRecords.length = 0;
  window.history.replaceState(null, "", "/portal/finance?f_status=Overdue&tab=invoices");
});
afterEach(() => unmount());
afterAll(() => dom.window.close());

const drawer = () => document.querySelector('[data-testid="portal-record-drawer"]');
const title = () => drawer()?.querySelector("h2")?.textContent;
const address = () => window.location.search;
const control = (name) =>
  [...document.querySelectorAll("button, a")].find(
    (item) => (item.getAttribute("aria-label") ?? item.textContent.trim()) === name
  );

/** The parts of Next's router that these pages meet, around `children` that never draw again by themselves. */
async function loadRouter() {
  const [{ SearchParamsContext }, { AppRouterContext }] = await Promise.all([
    import("next/dist/shared/lib/hooks-client-context.shared-runtime"),
    import("next/dist/shared/lib/app-router-context.shared-runtime"),
  ]);
  return function Router({ children, links }) {
    const [{ push, search }, navigate] = useState({ push: false, search: address() });
    const params = useMemo(() => new URLSearchParams(search), [search]);
    useInsertionEffect(() => {
      if (push && address() !== search) {
        originalPush.call(window.history, { __NA: true }, "", window.location.pathname + search);
      }
    }, [push, search]);
    useInsertionEffect(() => {
      const takeIn = () => startTransition(() => navigate({ push: false, search: address() }));
      const follow = () => {
        if (router.late) {
          router.late.push(takeIn);
        } else {
          takeIn();
        }
      };
      // Next follows the page's own writes too, a moment later.
      window.history.pushState = function pushState(...write) {
        originalPush.apply(this, write);
        follow();
      };
      window.history.replaceState = function replaceState(...write) {
        originalReplace.apply(this, write);
        follow();
      };
      window.addEventListener("popstate", follow);
      return () => {
        window.history.pushState = originalPush;
        window.history.replaceState = originalReplace;
        window.removeEventListener("popstate", follow);
      };
    }, []);
    return (
      <SearchParamsContext value={params}>
        <AppRouterContext value={NO_ROUTER}>{children}</AppRouterContext>
        {Object.entries(links).map(([name, href]) => (
          <a
            href={href}
            key={name}
            onClick={(event) => {
              event.preventDefault();
              startTransition(() => navigate({ push: true, search: href }));
            }}
          >
            {name}
          </a>
        ))}
      </SearchParamsContext>
    );
  };
}

async function mount(page, links) {
  const [{ createRoot }, { PortalConfirmProvider }, { PortalToastProvider }, Router] =
    await Promise.all([
      import("react-dom/client"),
      import("@/components/portal/PortalConfirmDialog"),
      import("@/components/portal/PortalToast"),
      loadRouter(),
    ]);
  const container = document.createElement("main");
  document.body.append(container);
  const root = createRoot(container);
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <Router links={links}>{page}</Router>
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
}

const LINKS = {
  "First invoice": "?open=invoice&id=i-1",
  "Second invoice": "?open=invoice&id=i-2",
};

async function mountRecords() {
  const { useRecordDrawer } = await import("./recordDrawerContext");
  function Row() {
    const { current, openRecord } = useRecordDrawer();
    const id = current?.id ?? "";
    useEffect(() => {
      shownRecords.push(id);
    }, [id]);
    return (
      <button onClick={() => openRecord({ id: "i-1", kind: "invoice" })} type="button">
        First row
      </button>
    );
  }
  const [
    { RecordBody, RecordHeader, RecordTitle },
    { RecordDrawerFrame },
    { useReportUnsavedChanges },
  ] = await Promise.all([
    import("./RecordDocument"),
    import("./RecordDrawerFrame"),
    import("@/components/portal/PortalUnsavedChanges"),
  ]);
  function Invoice({ id }) {
    const [note, setNote] = useState("");
    useReportUnsavedChanges(note !== "");
    return (
      <>
        <RecordHeader area="Finance" code={id} noun="invoice" />
        <RecordBody>
          <RecordTitle chips={[]} title={id} />
          <button onClick={() => setNote("typed")} type="button">
            Type a note
          </button>
          {note}
        </RecordBody>
      </>
    );
  }
  await mount(
    <RecordDrawerFrame
      allowed
      listedIds={() => LISTED}
      renderRecord={({ id }) => <Invoice id={id} />}
    >
      <Row />
    </RecordDrawerFrame>,
    LINKS
  );
}

async function press(name) {
  const item = control(name);
  item.focus();
  await act(async () => item.click());
}

const shows = async (id) => {
  await until(() => title() === id);
  expect(title()).toBe(id);
};
const isClosed = async () => {
  await until(() => !drawer());
  expect(drawer()).toBeNull();
};
const goBack = () => act(async () => window.history.back());

test("A record link pressed on its own page opens it, and Back returns to the filters there", async () => {
  await mountRecords();
  const before = address();
  await press("First invoice");
  await shows("i-1");
  expect(address()).toBe(LINKS["First invoice"]);
  await goBack();
  await isClosed();
  expect(address()).toBe(before);
});

test("It opens over another record, stays for the same one, and opens again after closing", async () => {
  await mountRecords();
  await press("First invoice");
  await shows("i-1");
  await press("Second invoice");
  await shows("i-2");
  expect(drawer().contains(document.activeElement)).toBe(true);
  await press("Second invoice");
  await shows("i-2");
  await press("Close invoice");
  await isClosed();
  expect(address()).toBe("");
  await press("Second invoice");
  await shows("i-2");
});

test("Unsaved text is asked about before a link takes the record away", async () => {
  await mountRecords();
  await press("First invoice");
  await shows("i-1");
  await press("Type a note");
  await press("Second invoice");
  await until(() => control("Keep editing"));
  expect(title()).toBe("i-1");
  await press("Keep editing");
  await until(() => !control("Keep editing"));
  expect(drawer().textContent).toContain("typed");
  await press("Second invoice");
  await until(() => control("Discard changes"));
  await press("Discard changes");
  await shows("i-2");
});

test("A record that is closing does not come back when the router catches up with its opening", async () => {
  await mountRecords();
  router.late = [];
  await press("First row");
  await shows("i-1");
  const [catchUp] = router.late;
  const { back } = window.history;
  // Close goes back through history. Until that arrives, the address still names the record.
  window.history.back = noop;
  await act(async () => control("Close invoice").click());
  await act(async () => catchUp());
  expect(shownRecords).toEqual(["", "i-1", ""]);
  router.late = null;
  window.history.back = back;
  await goBack();
  await isClosed();
  expect(shownRecords).toEqual(["", "i-1", ""]);
});

test("A link pressed while a record is closing opens its own record at once", async () => {
  await mountRecords();
  await press("First row");
  await shows("i-1");
  const { back } = window.history;
  // A step through history that takes longer than the person.
  window.history.back = noop;
  await act(async () => control("Close invoice").click());
  await press("Second invoice");
  window.history.back = back;
  expect(title()).toBe("i-2");
  expect(shownRecords).toEqual(["", "i-1", "", "i-2"]);
});

test("A link that opens a form does so on its own page, again after the form was closed", async () => {
  const [{ usePortalNotificationDeepLink }, { useSearchParams }] = await Promise.all([
    import("@/components/portal/usePortalNotificationDeepLink"),
    import("next/navigation"),
  ]);
  const opened = [];
  const openModal = (kind) => opened.push(kind);
  function Forms() {
    const deepLinkHandledRef = useRef("");
    usePortalNotificationDeepLink({
      allowed: true,
      canFetch: true,
      deepLinkHandledRef,
      jobCards: JOB_CARDS,
      openModal,
      searchParams: useSearchParams(),
    });
    return null;
  }
  await mount(<Forms />, { Assign: "?open=assignOperationsOwner&id=job-1" });
  await press("Assign");
  expect(opened).toEqual(["assignOperationsOwner"]);
  // What closing the form does to its address.
  await act(async () => window.history.replaceState(null, "", "/portal/finance"));
  await press("Assign");
  expect(opened).toHaveLength(2);
});
