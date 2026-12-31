import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { fakeConvex } from "./dashboard/homeReads.fixture";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/queries",
});
const convex = fakeConvex();
let refused = false;
mock.module("convex/react", () => ({
  useConvex: () => convex.client,
  useConvexAuth: () => ({ isAuthenticated: !refused, isLoading: false }),
  useMutation: () => async () => undefined,
  useQueries: () => ({ answer: refused ? new Error("UNAUTHENTICATED") : [] }),
  // As in the real client: a refused read is thrown into the component that asked.
  useQuery: () => {
    if (refused) {
      throw new Error("UNAUTHENTICATED");
    }
    return [];
  },
}));
mock.module("@/components/portal/PortalToast", () => ({ usePortalToast: () => ({}) }));

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of ["document", "HTMLElement", "Element", "Node"]) {
    globalThis[key] = dom.window[key];
  }
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

test("the Finance home asks nothing once the sign-in has ended", async () => {
  const [{ useHomeData }, { createRoot }] = await Promise.all([
    import("./dashboard/useHomeData"),
    import("react-dom/client"),
  ]);
  function Home({ signedIn }) {
    useHomeData({
      blocks: new Set(["decisions", "overdue", "payments"]),
      dateRange: { from: null, to: null },
      personaId: "finance",
      signedIn,
      today: "2026-12-31",
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Home signedIn />));
  expect(convex.watched()).toContain("waiting");
  await act(async () => root.render(<Home signedIn={false} />));
  const left = convex.watched();
  await act(async () => root.unmount());
  expect(left).toEqual([]);
});

test("a refused read of the saved layouts leaves the page behind the search window", async () => {
  const [{ useLayoutCommands }, { createRoot }] = await Promise.all([
    import("./useLayoutCommands"),
    import("react-dom/client"),
  ]);
  function Search() {
    useLayoutCommands({ apply: () => true, tableId: "queries" });
    return null;
  }
  const node = document.createElement("div");
  // No boundary here, so React takes down everything it drew, as the portal's error screen does.
  const root = createRoot(node, { onUncaughtError: () => undefined });
  const draw = (open) =>
    act(async () =>
      root.render(
        <>
          <p>half typed form</p>
          {open ? <Search /> : null}
        </>
      )
    );
  await draw(true);
  expect(node.textContent).toBe("half typed form");
  await draw(false);
  refused = true;
  await draw(true);
  const shown = node.textContent;
  await act(async () => root.unmount());
  expect(shown).toBe("half typed form");
});
