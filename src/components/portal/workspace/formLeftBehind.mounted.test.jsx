import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { Activity, act, StrictMode } from "react";
import { getPermissionsForRoles } from "@/lib/portal/permissions";

/** Next keeps a page that was left: hidden, with its state, until a link or Back shows it again. */
const LIST = "/portal/accounts/job-cards";
const LINK = `${LIST}?open=jobCard&queryId=query-one`;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: `https://citius.test${LIST}`,
});
const noop = () => undefined;
const confirmedQuery = {
  clientName: "Sample Outfitters",
  destination: "Baku",
  id: "query-one",
  paxCount: 2,
  queryCode: "Q-0002",
};
let model;
let unmount = noop;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of ["window", "document", "HTMLElement", "Element", "Node", "Event"]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  mock.module("next/navigation", () => ({
    usePathname: () => LIST,
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
  }));
  mock.module("convex/react", () => ({
    useAction: () => async () => undefined,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => async () => undefined,
    usePaginatedQuery: () => ({ loadMore: noop, results: [], status: "Exhausted" }),
    useQuery: (reference, args) =>
      args !== "skip" && getFunctionName(reference) === "crm/queries:getDetail"
        ? confirmedQuery
        : undefined,
  }));
});
afterEach(() => unmount());
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mount() {
  const [
    { createRoot },
    { PortalAccessProvider },
    { PortalToastProvider },
    { PortalConfirmProvider },
    { usePortalNotificationDeepLink },
    { usePortalWorkspaceState },
  ] = await Promise.all([
    import("react-dom/client"),
    import("../PortalAccessContext"),
    import("../PortalToast"),
    import("../PortalConfirmDialog"),
    import("../usePortalNotificationDeepLink"),
    import("../usePortalWorkspaceState"),
  ]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function List({ search }) {
    model = usePortalWorkspaceState("accounts-job-cards", new URLSearchParams(search));
    usePortalNotificationDeepLink(model.chrome.deepLink);
    return null;
  }
  const access = {
    allowed: true,
    permissions: getPermissionsForRoles(["Admin"]),
    roles: ["Admin"],
  };
  /** Goes to an address, as the router does: the address changes, then the list is shown or hidden. */
  const goTo = async (address) => {
    window.history.replaceState(null, "", address);
    const { pathname, search } = window.location;
    await act(async () =>
      root.render(
        // Strict, as `next dev` is: it runs the clean-up once more when a page shows.
        <StrictMode>
          <PortalAccessProvider access={access}>
            <PortalToastProvider>
              <PortalConfirmProvider>
                <Activity mode={pathname === LIST ? "visible" : "hidden"}>
                  <List search={search} />
                </Activity>
              </PortalConfirmProvider>
            </PortalToastProvider>
          </PortalAccessProvider>
        </StrictMode>
      )
    );
  };
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  return goTo;
}
const openForm = () => model.modal.modal;

test("A form that a link opened is gone after Back, and only its own link brings it again", async () => {
  const goTo = await mount();
  await goTo(LINK);
  expect(openForm()).toBe("jobCard");
  await goTo("/portal");
  await goTo(LIST);
  expect(openForm()).toBeNull();
  expect(window.location.search).toBe("");
  await goTo("/portal");
  await goTo(LINK);
  expect(openForm()).toBe("jobCard");
  expect(model.modal.form.queryId).toBe("query-one");
  // Forward, or the same link once more.
  await goTo("/portal");
  await goTo(LINK);
  expect(openForm()).toBe("jobCard");
});

test("A form that a button opened is gone after its page was left", async () => {
  const goTo = await mount();
  await goTo(LIST);
  await act(async () => model.chrome.header.openModal("query"));
  expect(openForm()).toBe("query");
  await goTo("/portal");
  await goTo(LIST);
  expect(openForm()).toBeNull();
});
