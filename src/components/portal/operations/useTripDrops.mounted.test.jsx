import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/portal/operations",
});
const TRIP = { jobCardId: "jobCards_1" };
const FILES = Array.from({ length: 9 }, (_, at) => new File(["x"], `passport-${at}.jpg`));
const realFetch = globalThis.fetch;
/** Each file the server was sent, answered when the test says so. */
const sent = [];
const ended = [];
let guard;
let drops;
let root;

mock.module("convex/react", () => ({
  useMutation: (reference) => (args) => {
    if (getFunctionName(reference).endsWith(":endDrop")) {
      ended.push(args.dropId);
      return Promise.resolve(null);
    }
    return Promise.resolve({ dropId: "drop-1" });
  },
}));
mock.module("@/lib/auth-client", () => ({
  authClient: { convex: { token: async () => ({ data: { token: "token" } }) } },
}));
mock.module("@/components/portal/PortalUnsavedChanges", () => ({
  useUnsavedChangesGuard: (options) => {
    guard = options;
  },
}));

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

beforeAll(async () => {
  for (const name of ["window", "document", "localStorage", "HTMLElement", "Node", "Event"]) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: name === "window" ? dom.window : dom.window[name],
      writable: true,
    });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = (_url, { body }) =>
    new Promise((resolve) => {
      sent.push({ arrive: () => resolve(new Response("{}")), name: body.name });
    });
  const [{ createRoot }, { useTripDrops }] = await Promise.all([
    import("react-dom/client"),
    import("./useTripDrops"),
  ]);
  const Sender = () => {
    drops = useTripDrops();
    return null;
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Sender />));
});

afterAll(async () => {
  await act(async () => root.unmount());
  globalThis.fetch = realFetch;
});

test("Leaving sends no further passport, and names those that did not get in", async () => {
  let sending;
  act(() => {
    sending = drops.add(TRIP, FILES);
  });
  await settle();
  expect(guard.unsaved).toBe(true);
  expect(sent.map(({ name }) => name)).toEqual(FILES.slice(0, 4).map(({ name }) => name));

  await act(async () => guard.close());
  expect(guard.unsaved).toBe(false);
  for (const { arrive } of sent) {
    arrive();
  }
  await settle();

  await sending;
  expect(ended).toEqual(["drop-1"]);
  expect(sent).toHaveLength(4);
  expect(drops.of(TRIP)).toMatchObject({ sent: 0, total: 0, unsent: [] });
  expect(drops.lost(TRIP).map(({ name }) => name)).toEqual(FILES.slice(4).map(({ name }) => name));
});
