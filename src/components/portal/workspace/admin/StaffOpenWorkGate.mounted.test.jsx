import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act } from "react";
import { questionIsIn, until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal/settings",
});

let answer = { status: "pending" };
const actualConvexReact = await import("convex/react");
mock.module("convex/react", () => ({
  ...actualConvexReact,
  useQuery_experimental: () => answer,
}));

let createRoot;
let PortalConfirmProvider;
let usePortalConfirm;
let StaffOpenWorkGate;
let refusedInOneLine;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of ["HTMLElement", "SVGElement", "Element", "Node", "Event", "KeyboardEvent"]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalConfirmProvider, usePortalConfirm } = await import(
    "@/components/portal/PortalConfirmDialog"
  ));
  ({ refusedInOneLine } = await import("./refusedInOneLine"));
  ({ StaffOpenWorkGate } = await import("./StaffOpenWorkGate"));
});

afterAll(() => dom.window.close());

const WORK = {
  complete: true,
  groups: [
    {
      count: 7,
      handOver: "Assign another Operations SPOC on the Job Card.",
      heading: "Operations SPOC of 7 open Job Cards",
      items: [
        { href: "/portal/job-cards?open=assignOperationsOwner&id=1", label: "JC-1 Acme, Bali" },
        { href: "/portal/job-cards?open=assignOperationsOwner&id=2", label: "JC-2 Acme, Goa" },
      ],
      kind: "operationsJobCards",
      more: false,
    },
  ],
  name: "Meera Joshi",
};

function Question() {
  const { confirm } = usePortalConfirm();
  const question = () =>
    confirm({
      confirmLabel: "Delete",
      danger: true,
      gate: (contents) => <StaffOpenWorkGate staffId="staff-1">{contents}</StaffOpenWorkGate>,
      message: "Delete meera@example.invalid? This cannot be undone.",
      title: "Delete this staff member?",
    });
  return (
    <button onClick={question} type="button">
      Delete
    </button>
  );
}

async function ask(first) {
  answer = first;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = () =>
    act(async () =>
      root.render(
        <PortalConfirmProvider>
          <Question />
        </PortalConfirmProvider>
      )
    );
  await render();
  await act(async () => container.querySelector("button").click());
  await until(questionIsIn);
  return {
    answers: async (next) => {
      answer = next;
      await render();
    },
    dialog: () => document.querySelector('[role="alertdialog"]'),
    hold: () => document.querySelector('[data-testid="portal-confirm-hold"]'),
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("the question before a staff member is deleted", () => {
  test("lists the open work with links and keeps Delete off", async () => {
    const view = await ask({ data: WORK, status: "success" });
    const text = view.dialog().textContent;
    expect(text).toContain("Meera Joshi still has open work.");
    expect(text).toContain("Operations SPOC of 7 open Job Cards");
    expect(text).toContain("5 more");
    expect(text).toContain("Assign another Operations SPOC on the Job Card.");
    expect(
      [...view.dialog().querySelectorAll("a")].map((link) => link.getAttribute("href"))
    ).toEqual(WORK.groups[0].items.map((item) => item.href));
    expect(view.hold().disabled).toBe(true);
    await view.unmount();
  });

  test("waits for the answer, then asks as before when there is nothing", async () => {
    const view = await ask({ status: "pending" });
    expect(view.dialog().textContent).toContain("Checking for open work…");
    expect(view.hold().disabled).toBe(true);
    await view.answers({
      data: { complete: true, groups: [], name: "Meera Joshi" },
      status: "success",
    });
    await act(async () => undefined);
    await view.unmount();

    const settled = await ask({
      data: { complete: true, groups: [], name: "Meera Joshi" },
      status: "success",
    });
    expect(settled.dialog().textContent).not.toContain("open work");
    expect(settled.hold().disabled).toBe(false);
    await settled.unmount();
  });

  test("says when Not every record that may name Meera Joshi could be looked at, and keeps Delete off", async () => {
    const work = { complete: false, groups: [], name: "Meera Joshi" };
    const view = await ask({ data: work, status: "success" });
    expect(view.dialog().textContent).toContain(
      "Not every record that may name Meera Joshi could be looked at"
    );
    expect(view.dialog().textContent).toContain("Switch them off in Edit staff instead.");
    expect(view.hold().disabled).toBe(true);
    await view.unmount();
    const both = await ask({ data: { ...WORK, complete: false }, status: "success" });
    expect(both.dialog().textContent).toContain("Operations SPOC of 7 open Job Cards");
    expect(both.dialog().textContent).toContain(
      "Not every record that may name Meera Joshi could be looked at"
    );
    await both.unmount();
  });

  test("leaves the decision to the server when the list cannot be read", async () => {
    const view = await ask({ error: new Error("offline"), status: "error" });
    expect(view.hold().disabled).toBe(false);
    await view.unmount();
  });

  test("shows the first line of the server's refusal, and other errors as they are", async () => {
    const refusal = new ConvexError(
      "Meera Joshi was not deleted.\nOperations SPOC of 1 open Job Card"
    );
    await expect(refusedInOneLine(Promise.reject(refusal))).rejects.toMatchObject({
      data: "Meera Joshi was not deleted.",
    });
    const offline = new TypeError("Failed to fetch");
    await expect(refusedInOneLine(Promise.reject(offline))).rejects.toBe(offline);
    expect(await refusedInOneLine(Promise.resolve("done"))).toBe("done");
  });
});
