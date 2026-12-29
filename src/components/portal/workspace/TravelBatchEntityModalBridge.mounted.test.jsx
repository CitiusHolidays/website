import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { Activity, act } from "react";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { TRAVEL_BATCH_MODAL } from "@/lib/portal/workspaceContract";
import { until } from "../portalTestWaits";

/** A series is saved from the Job Cards list, by the form as the list draws it. */
const LIST = "/portal/job-cards";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: `https://citius.test${LIST}`,
});
const noop = () => undefined;
const SERIES = {
  confirmedPax: "12",
  destination: "Bali",
  jobCardId: "job-1",
  travelEndDate: "2027-01-09",
  travelStartDate: "2027-01-04",
};
/** Every save that was sent, and how it ends. */
const sent = [];
const notices = [];
/** What the form on screen was given. */
let dialog;
let model;
let unmount = noop;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of ["window", "document", "HTMLElement", "Element", "Node", "Event"]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.MutationObserver = dom.window.MutationObserver;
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
    useQuery: noop,
  }));
  mock.module("@/components/portal/PortalToast", () => ({
    usePortalToast: () => ({
      error: (text) => notices.push(text),
      success: (text) => notices.push(text),
    }),
  }));
  mock.module("@/components/portal/EntityModal", () => ({
    EntityModal: (props) => {
      dialog = props;
      return null;
    },
  }));
});
afterEach(() => unmount());
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mount() {
  sent.length = 0;
  notices.length = 0;
  const [
    { createRoot },
    { PortalAccessProvider },
    { PortalConfirmProvider },
    { usePortalWorkspaceState },
    { TravelBatchEntityModalBridge },
  ] = await Promise.all([
    import("react-dom/client"),
    import("../PortalAccessContext"),
    import("../PortalConfirmDialog"),
    import("../usePortalWorkspaceState"),
    import("./TravelBatchEntityModalBridge"),
  ]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function List() {
    model = usePortalWorkspaceState("job-cards", new URLSearchParams());
    return <TravelBatchEntityModalBridge workspace={model.modal} />;
  }
  const access = {
    allowed: true,
    permissions: getPermissionsForRoles(["Admin"]),
    roles: ["Admin"],
  };
  const goTo = async (address) => {
    window.history.replaceState(null, "", address);
    await act(async () =>
      root.render(
        <PortalAccessProvider access={access}>
          <PortalConfirmProvider>
            <Activity mode={address === LIST ? "visible" : "hidden"}>
              <List />
            </Activity>
          </PortalConfirmProvider>
        </PortalAccessProvider>
      )
    );
  };
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await goTo(LIST);
  await open(TRAVEL_BATCH_MODAL, SERIES);
  return goTo;
}

const open = (kind, initial) => act(async () => model.chrome.header.openModal(kind, initial));
async function save() {
  // Not awaited: a save ends only when the test says so.
  act(() => {
    dialog.submit({ preventDefault: noop });
  });
  await act(async () => until(() => sent.length > 0));
}
const end = (finish) =>
  act(async () => {
    finish(sent[0]);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const succeed = () => end(({ resolve }) => resolve("batch-1"));
const fail = () => end(({ reject }) => reject(new Error("Not saved")));

test("A saved series closes its form, and a second press sends nothing", async () => {
  await mount();
  await save();
  expect(dialog.isSaving).toBe(true);
  act(() => {
    dialog.submit({ preventDefault: noop });
  });
  expect(sent.map(({ name }) => name)).toEqual(["crm/jobCards:createTravelBatch"]);
  expect(sent[0].args).toMatchObject({ destination: "Bali", jobCardId: "job-1" });
  await succeed();
  expect(dialog.modal).toBeNull();
  expect(notices).toEqual(["Saved"]);
});

test("A series that is not saved says so in its form, which stays open with its text", async () => {
  await mount();
  await save();
  await fail();
  expect(dialog.modal).toBe(TRAVEL_BATCH_MODAL);
  expect(dialog.error).toBe("Not saved");
  expect(dialog.isSaving).toBe(false);
  expect(dialog.form.destination).toBe("Bali");
  expect(notices).toEqual([]);
});

test.each([
  ["lands", succeed],
  ["fails", fail],
])(
  "A series save that %s after its page was left takes no other form along",
  async (how, finish) => {
    const goTo = await mount();
    await save();
    await goTo("/portal");
    await goTo(LIST);
    // The series is still being saved, so nothing opens over it and nothing is sent again.
    await open("query", { clientName: "Second client" });
    act(() => {
      dialog.submit({ preventDefault: noop });
    });
    expect(sent).toHaveLength(1);
    await finish();
    expect(dialog.modal).toBe(how === "lands" ? null : TRAVEL_BATCH_MODAL);
    await act(async () => model.modal.closeModal());
    await open("query", { clientName: "Second client" });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(dialog.modal).toBe("query");
    expect(dialog.form.clientName).toBe("Second client");
  }
);

test("A series that fails while its page is away gives a notice, and is there on return", async () => {
  const goTo = await mount();
  await save();
  await goTo("/portal");
  await fail();
  expect(notices).toEqual(["Not saved"]);
  await goTo(LIST);
  expect(dialog.modal).toBe(TRAVEL_BATCH_MODAL);
  expect(dialog.form.destination).toBe("Bali");
  expect(dialog.error).toBe("Not saved");
});
