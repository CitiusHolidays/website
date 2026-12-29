import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { Activity, act, Fragment, StrictMode } from "react";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { until } from "../portalTestWaits";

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
/** Every save that was sent, and how it ends. */
const sent = [];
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
    useMutation: (reference) => (args) =>
      new Promise((resolve, reject) => {
        sent.push({ args, name: getFunctionName(reference), reject, resolve });
      }),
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

async function mount({ strict = false } = {}) {
  sent.length = 0;
  // Strict, as `next dev` is: it runs the clean-up once more when a page shows.
  const Mode = strict ? StrictMode : Fragment;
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
        <Mode>
          <PortalAccessProvider access={access}>
            <PortalToastProvider>
              <PortalConfirmProvider>
                <Activity mode={pathname === LIST ? "visible" : "hidden"}>
                  <List search={search} />
                </Activity>
              </PortalConfirmProvider>
            </PortalToastProvider>
          </PortalAccessProvider>
        </Mode>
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

test.each([true, false])(
  "A form that a link opened is gone after Back, and only its own link brings it again (strict: %p)",
  async (strict) => {
    const goTo = await mount({ strict });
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
  }
);

test("A form that a button opened is gone after its page was left", async () => {
  const goTo = await mount();
  await goTo(LIST);
  await act(async () => model.chrome.header.openModal("query"));
  expect(openForm()).toBe("query");
  await goTo("/portal");
  await goTo(LIST);
  expect(openForm()).toBeNull();
});

/** Presses Save and waits until its request is on its way. */
async function pressSave() {
  const before = sent.length;
  const { submit } = model.modal;
  await act(async () => {
    submit({ preventDefault: noop });
    await until(() => sent.length > before);
  });
}
const end = (finish) =>
  act(async () => {
    finish(sent.at(-1));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

async function saveATraveller(goTo) {
  await goTo(LIST);
  const first = { fullName: "First Person", jobCardId: "job-one" };
  await act(async () => model.chrome.header.openModal("traveller", first));
  await pressSave();
  await goTo("/portal");
}

test("A form left while it saves is still there and sends nothing twice, until its save lands", async () => {
  const goTo = await mount();
  await saveATraveller(goTo);
  await goTo(LIST);
  expect(openForm()).toBe("traveller");
  expect(model.modal.isSaving).toBe(true);
  // Nothing else opens or sends meanwhile, so this save cannot close or fill another form.
  await act(async () => model.chrome.header.openModal("query"));
  await act(async () => model.modal.submit({ preventDefault: noop }));
  expect(openForm()).toBe("traveller");
  expect(sent).toHaveLength(1);
  await end(({ resolve }) => resolve("traveller-one"));
  expect(openForm()).toBeNull();
  await act(async () => model.chrome.header.openModal("traveller", { fullName: "Second Person" }));
  expect(model.modal.form.fullName).toBe("Second Person");
});

test("A save that lands while its page is away leaves no form behind", async () => {
  const goTo = await mount();
  await saveATraveller(goTo);
  await end(({ resolve }) => resolve("traveller-one"));
  await goTo(LIST);
  expect(openForm()).toBeNull();
  await act(async () => model.chrome.header.openModal("query"));
  expect(openForm()).toBe("query");
});

test("A save that fails while its page is away has its form there on return, and only then", async () => {
  const goTo = await mount();
  await saveATraveller(goTo);
  await end(({ reject }) => reject(new Error("Sample service unavailable")));
  await goTo(LIST);
  expect(openForm()).toBe("traveller");
  expect(model.modal.form.fullName).toBe("First Person");
  expect(model.modal.error).toBe("Sample service unavailable");
  expect(model.modal.isSaving).toBe(false);
  await goTo("/portal");
  await goTo(LIST);
  expect(openForm()).toBeNull();
});

test("Its own link does not open a form afresh over what a failed save kept", async () => {
  const link = `${LIST}?open=salesDecision&id=query-one`;
  const goTo = await mount();
  await goTo(link);
  expect(openForm()).toBe("salesDecision");
  await act(async () =>
    model.modal.patchForm({ lostReason: "Went elsewhere", salesDecision: "Order Lost" })
  );
  await pressSave();
  await goTo("/portal");
  await end(({ reject }) => reject(new Error("Sample service unavailable")));
  await goTo(link);
  expect(model.modal.form.lostReason).toBe("Went elsewhere");
  expect(model.modal.error).toBe("Sample service unavailable");
});

test("A file that did not arrive stays with its own query, and never joins the next one", async () => {
  const upload = spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  const goTo = await mount();
  await goTo(LIST);
  await act(async () => model.chrome.header.openModal("query", { clientName: "First Client" }));
  await act(async () => model.modal.setPendingQueryFiles([new File(["x"], "first.pdf")]));
  await pressSave();
  await goTo("/portal");
  await end(({ resolve }) => resolve({ id: "query-new" }));
  await end(({ resolve }) => resolve("https://files.example.test/upload"));
  await goTo(LIST);
  expect(openForm()).toBe("query");
  expect(model.modal.form).toMatchObject({ clientName: "First Client", entityId: "query-new" });
  expect(model.modal.pendingQueryFiles.map(({ name }) => name)).toEqual(["first.pdf"]);
  expect(model.modal.error).toContain("first.pdf did not arrive");
  await act(async () => model.modal.closeModal());
  await act(async () => model.chrome.header.openModal("query"));
  expect(model.modal.form.entityId ?? "").toBe("");
  expect(model.modal.pendingQueryFiles).toEqual([]);
  upload.mockRestore();
});
