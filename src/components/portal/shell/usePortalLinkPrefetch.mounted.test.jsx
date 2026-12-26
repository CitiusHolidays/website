import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/elsewhere",
});
const loaded = new Set();
const prefetched = [];
const asked = [];
const router = { prefetch: (page) => prefetched.push(page) };
let container;
let root;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of ["document", "Element", "Event", "HTMLElement", "Node"]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.window = dom.window;
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/elsewhere",
    useRouter: () => router,
  }));
  mock.module("convex/react", () => ({
    useQuery: (_reference, args) => asked.push(args),
  }));
  mock.module("@/components/portal/workspace/admin/LeaveView", () => {
    loaded.add("Leave");
    return { LeaveView: () => null };
  });
  mock.module("@/components/portal/jobCard/JobCardDocument", () => {
    loaded.add("Job Card");
    return { default: () => null };
  });
  const { usePortalLinkPrefetch } = await import("./usePortalLinkPrefetch");
  function Page() {
    usePortalLinkPrefetch();
    return (
      <>
        <a href="/portal/job-cards/jc-1">BLR0001</a>
        <a href="/portal/job-cards/jc-2">BLR0002</a>
        <a href="/portal/employees-on-leave?open=leave&id=l-1">Leave</a>
      </>
    );
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Page />));
});

afterEach(() => {
  navigator.connection = undefined;
  prefetched.length = 0;
});

afterAll(async () => {
  await act(async () => root.unmount());
  mock.restore();
  dom.window.close();
});

const pointAt = (text) =>
  act(async () => {
    [...container.querySelectorAll("a")]
      .find((link) => link.textContent === text)
      .dispatchEvent(new Event("pointerover", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

test("Pointing at a link downloads the code of its page, once, and asks for no record", async () => {
  await pointAt("BLR0001");
  expect([...loaded]).toEqual(["Job Card"]);
  await pointAt("BLR0002");
  await pointAt("Leave");
  expect([...loaded]).toEqual(["Job Card", "Leave"]);
  expect(prefetched).toHaveLength(3);
  expect(asked).toEqual([]);
});
