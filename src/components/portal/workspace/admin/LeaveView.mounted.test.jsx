import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { drawBothRowLayouts } from "@/components/portal/rowLayoutTestDom";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { until } from "../../portalTestWaits";

// Imported after the DOM globals exist, so the menu primitives see a browser environment.
let LeaveView;
let PortalConfirmProvider;
let PortalToastProvider;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/employees-on-leave",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  ({ LeaveView } = await import("./LeaveView"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
});

afterEach(() => setSystemTime());
afterAll(() => dom.window.close());

const noop = () => undefined;
const noopMutation = async () => undefined;
const manageLeave = (permission) => permission === P.MANAGE_LEAVE;
const noPermissions = () => false;

/** As the server sends them to HR, who may edit and delete every request. */
const ROWS = [
  {
    canApproveHr: true,
    canDelete: true,
    canEdit: true,
    canReject: true,
    department: "Ticketing",
    endDate: "2026-11-12",
    finalReviewStatus: "Approved",
    headReviewStatus: "Approved",
    hrReviewStatus: "Pending",
    id: "leave-hr",
    leaveType: "Casual",
    reason: "Bank work",
    staffId: "staff-gauri",
    staffName: "Gauri Deshpande",
    startDate: "2026-11-12",
    status: "Pending",
  },
  {
    canApproveHead: true,
    canDelete: true,
    canEdit: true,
    canReject: true,
    department: "Operations",
    endDate: "2026-11-25",
    headReviewerRole: "HR",
    headReviewStatus: "Pending",
    hrReviewStatus: "Pending",
    id: "leave-head",
    leaveType: "Privilege",
    reason: "Annual holiday",
    staffId: "staff-esha",
    staffName: "Esha Banerjee",
    startDate: "2026-11-18",
    status: "Pending",
  },
  {
    canDelete: true,
    canEdit: true,
    department: "Sales",
    endDate: "2026-11-06",
    headReviewStatus: "Approved",
    hrReviewStatus: "Approved",
    id: "leave-away",
    leaveType: "Casual",
    reason: "Family function",
    staffId: "staff-aarti",
    staffName: "Aarti Kulkarni",
    startDate: "2026-11-05",
    status: "Approved",
  },
  {
    canDelete: true,
    canEdit: true,
    department: "Sales",
    endDate: "2026-11-10",
    headApproverName: "Bhavesh Mehta",
    headReviewStatus: "Pending",
    hrReviewStatus: "Pending",
    id: "leave-not-mine",
    leaveType: "Casual",
    reason: "Doctor's appointment",
    staffId: "staff-ojas",
    staffName: "Ojas Kapoor",
    startDate: "2026-11-09",
    status: "Pending",
  },
];

async function mount(props) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (changes) =>
    act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <LeaveView
              access={{ roles: ["HR"], staffId: "staff-hr" }}
              decideLeave={noopMutation}
              deleteItem={noop}
              has={manageLeave}
              leaveBalances={[{ availableDays: 4, fiscalYear: "2026-2027", leaveType: "Casual" }]}
              openModal={noop}
              removeLeave={noopMutation}
              rows={ROWS}
              {...props}
              {...changes}
            />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
  await render();
  return {
    container,
    rerender: render,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

function waitingSection(container) {
  return container.querySelector('section[aria-labelledby="leave-waiting-heading"]');
}

async function click(element) {
  await act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    await Promise.resolve();
  });
}

/** Opens a row's More menu from the keyboard and returns its choices. */
async function openMenu(view, name) {
  const more = view.container.querySelector(
    `button[aria-label="More actions for leave for ${name}"]`
  );
  await act(async () => {
    more?.focus();
    more?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
    await Promise.resolve();
  });
  const choices = () => [...document.querySelectorAll('[role="menuitem"]')];
  await until(() => choices().length > 0);
  return choices().map((item) => item.textContent);
}

const menuChoice = (name) => document.querySelector(`[role="menuitem"][aria-label="${name}"]`);
const tableNames = (view) =>
  [...view.container.querySelectorAll("tbody tr")].map(
    (row) => row.querySelector("td").textContent
  );

describe("LeaveView approver queue", () => {
  test("lists exactly the rows the approver can act on, soonest start first", async () => {
    const view = await mount({});
    const section = waitingSection(view.container);

    expect(section?.querySelector("h2")?.textContent).toBe("Waiting for approval2");
    const names = [...(section?.querySelectorAll("li") ?? [])].map(
      (item) => item.querySelector("span")?.textContent
    );
    expect(names).toEqual(["Gauri Deshpande", "Esha Banerjee"]);
    expect(section?.textContent).not.toContain("Ojas Kapoor");
    expect(section?.textContent).not.toContain("Aarti Kulkarni");
    expect(section?.textContent).toContain("Head approved, waits for HR");
    // The whole sentence stays for a pointer, a screen reader and a touch screen.
    expect(section?.querySelector('[title="Head approved · waiting for HR"]')).not.toBeNull();
    expect(section?.textContent).not.toContain("Soonest start first");

    await view.unmount();
  });

  test("the balances wait until it is known whether requests stand above them", async () => {
    const waiting = await mount({ rows: undefined });
    expect(waiting.container.textContent).not.toContain("My leave balances");
    expect(waiting.container.querySelector('[data-slot="leave-balances-loading"]')).not.toBeNull();
    await waiting.unmount();

    const here = await mount({});
    expect(here.container.textContent).toContain("My leave balances");
    expect(here.container.querySelector('[data-slot="leave-balances-loading"]')).toBeNull();
    await here.unmount();
  });

  test("Approve is a button, Reject is in the menu, and both decide at once as before", async () => {
    const calls = [];
    const decideLeave = (args) => {
      calls.push(args);
      return Promise.resolve();
    };
    const view = await mount({ decideLeave });
    const section = waitingSection(view.container);

    const approve = section?.querySelector('button[aria-label="Approve (HR) for Gauri Deshpande"]');
    expect(approve?.textContent).toBe("Approve (HR)");
    await click(approve);
    await openMenu(view, "Esha Banerjee");
    await click(menuChoice("Reject for Esha Banerjee"));

    expect(calls).toEqual([
      { leaveId: "leave-hr", status: "Approved" },
      { leaveId: "leave-head", status: "Rejected" },
    ]);

    await view.unmount();
  });

  test("a waiting request offers in the queue what its table row offered", async () => {
    const edits = [];
    const deletions = [];
    const own = {
      ...ROWS[1],
      canDelete: false,
      canReject: false,
      staffId: "staff-head",
      staffName: "Hari Head",
    };
    const notTheirs = { ...ROWS[0], canDelete: false, canEdit: false };
    const manager = await mount({
      deleteItem: (...args) => deletions.push(args),
      openModal: (...args) => edits.push(args),
    });
    expect(await openMenu(manager, "Gauri Deshpande")).toEqual(["Edit", "Reject", "Delete"]);
    await click(menuChoice("Edit leave for Gauri Deshpande"));
    expect(edits).toEqual([
      ["leave_create", expect.objectContaining({ entityId: "leave-hr", startDate: "2026-11-12" })],
    ]);
    await openMenu(manager, "Gauri Deshpande");
    await click(menuChoice("Delete leave for Gauri Deshpande"));
    expect(deletions[0][3].confirmMessage).toBe(
      "Delete pending Casual leave for Gauri Deshpande, 12/11/2026? This cannot be undone."
    );
    await manager.unmount();

    // A head who does not manage leave: decide for others, and edit only their own request.
    const head = await mount({
      access: { roles: ["Sales Head"], staffId: "staff-head" },
      has: noPermissions,
      rows: [notTheirs, own],
    });
    expect(await openMenu(head, "Gauri Deshpande")).toEqual(["Reject"]);
    await head.unmount();
    const again = await mount({
      access: { roles: ["Sales Head"], staffId: "staff-head" },
      has: noPermissions,
      rows: [own],
    });
    expect(await openMenu(again, "Hari Head")).toEqual(["Edit"]);
    await again.unmount();
  });

  test("a second press before the screen updates does not decide twice", async () => {
    const calls = [];
    let finish;
    const decideLeave = (args) => {
      calls.push(args);
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    const view = await mount({ decideLeave });
    await drawBothRowLayouts();
    const section = waitingSection(view.container);
    const approve = section?.querySelector('button[aria-label="Approve (HR) for Gauri Deshpande"]');
    await openMenu(view, "Gauri Deshpande");
    const reject = menuChoice("Reject for Gauri Deshpande");

    // All three presses land before React renders the locked buttons.
    await act(() => {
      for (const button of [approve, approve, reject]) {
        button.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
      }
    });

    expect(calls).toEqual([{ leaveId: "leave-hr", status: "Approved" }]);
    expect(approve.disabled).toBe(true);
    expect(approve.textContent).toBe("Saving…");
    expect(approve.querySelector("[data-label]")?.dataset.label).toBe("Approve (HR)");
    // The queue entry of this request, and no other.
    const dimmed = () => [...view.container.querySelectorAll(".portal-saving")];
    expect(dimmed().map((record) => record.tagName)).toEqual(["LI"]);
    expect(dimmed().every((record) => record.textContent.includes("Gauri Deshpande"))).toBe(true);

    await act(async () => finish());
    await until(() => !approve.disabled);
    expect(approve.disabled).toBe(false);
    expect(dimmed()).toEqual([]);

    await view.unmount();
  });

  test("focus stays in the queue when the decided request leaves it", async () => {
    const view = await mount({});
    const approve = waitingSection(view.container)?.querySelector(
      'button[aria-label="Approve (HR) for Gauri Deshpande"]'
    );
    // The browser drops focus to the body when the pressed button locks.
    await click(approve);
    await until(() => document.activeElement?.id);
    expect(document.activeElement?.id).toBe("leave-waiting-heading");

    await view.unmount();
  });

  const decided = { canApproveHr: false, canReject: false, status: "Approved" };

  test.each([
    ["Approve (HR)", "leave-waiting-heading", ROWS],
    ["Reject", "leave-waiting-heading", ROWS],
    ["Approve (HR)", "Leave requests", [ROWS[0], ROWS[2]]],
    ["Reject", "Leave requests", [ROWS[0], ROWS[2]]],
  ])("after %s, focus is on %s", async (choice, place, rows) => {
    const view = await mount({ rows });
    const name = `${choice} for Gauri Deshpande`;
    if (choice === "Reject") {
      await openMenu(view, "Gauri Deshpande");
      await click(menuChoice(name));
    } else {
      await click(waitingSection(view.container).querySelector(`button[aria-label="${name}"]`));
    }
    // The browser takes focus off a button that is locked or gone; jsdom can leave it there.
    document.activeElement.blur();
    await view.rerender({ rows: rows.map((row, at) => (at ? row : { ...row, ...decided })) });
    await until(() => document.activeElement !== document.body);
    const { activeElement } = document;
    expect(activeElement.id || activeElement.getAttribute("aria-label")).toBe(place);

    await view.unmount();
  });

  test("somebody else's decision on the last request moves no focus", async () => {
    const view = await mount({ rows: [ROWS[0]] });
    await view.rerender({ rows: [{ ...ROWS[0], ...decided }] });
    expect(waitingSection(view.container)).toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
    expect(document.activeElement).toBe(document.body);

    await view.unmount();
  });

  test("a Sales user with no approval flags sees no approver queue", async () => {
    const own = ROWS.filter((row) => row.id === "leave-not-mine").map((row) => ({
      ...row,
      staffId: "staff-sunil",
      staffName: "Sunil Sales",
    }));
    const view = await mount({
      access: { roles: ["Sales"], staffId: "staff-sunil" },
      has: noPermissions,
      rows: own,
    });

    expect(waitingSection(view.container)).toBeNull();
    expect(view.container.textContent).not.toContain("Waiting for approval");
    expect(view.container.textContent).not.toContain("Away today");
    expect(view.container.textContent).toContain("My leave balances");
    expect(view.container.textContent).not.toContain("No balance row");

    await view.unmount();
  });
});

describe("LeaveView long queue", () => {
  const many = Array.from({ length: 9 }, (_, index) => ({
    ...ROWS[0],
    id: `leave-${index}`,
    staffId: `staff-${index}`,
    staffName: `Person ${index}`,
    startDate: `2026-11-1${index}`,
  }));
  const listed = (view) => waitingSection(view.container)?.querySelectorAll("li").length;

  test("opens on the first five, says the true count and shows the rest on request", async () => {
    const view = await mount({ rows: many });
    const toggle = [...waitingSection(view.container).querySelectorAll("button")].at(-1);

    expect(waitingSection(view.container).querySelector("h2").textContent).toBe(
      "Waiting for approval9"
    );
    expect(listed(view)).toBe(5);
    expect(toggle.textContent).toBe("Show all 9 requests");
    await click(toggle);
    expect(listed(view)).toBe(9);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    await view.unmount();
  });
});

describe("LeaveView one place for each request", () => {
  test("requests in the queue are not repeated in the table", async () => {
    const view = await mount({});
    expect(tableNames(view)).toEqual(["Aarti Kulkarni", "Ojas Kapoor"]);

    await view.unmount();
  });

  test("a decided request moves to the table, and the balances do not open by themselves", async () => {
    const view = await mount({ rows: [ROWS[0]] });
    const balances = () =>
      view.container.querySelector('section[aria-label="My leave balances"] button');
    expect(balances().getAttribute("aria-expanded")).toBe("false");
    await view.rerender({
      rows: [{ ...ROWS[0], canApproveHr: false, canReject: false, status: "Approved" }],
    });
    expect(waitingSection(view.container)).toBeNull();
    expect(tableNames(view)).toEqual(["Gauri Deshpande"]);
    expect(balances().getAttribute("aria-expanded")).toBe("false");
    expect(view.container.textContent).not.toContain("Bereavement");
    await click(balances());
    expect(view.container.textContent).toContain("before any pending request is approved");
    expect(view.container.querySelector("dl").textContent).toContain("Casual4.0");

    await view.unmount();
  });

  test.each([
    [false, "No other leave requests."],
    [true, "No other requests match."],
  ])(
    "when every request waits in the queue the table says so (filters: %p)",
    async (filtersActive, text) => {
      const view = await mount({ filtersActive, rows: ROWS.slice(0, 2) });
      expect(view.container.querySelector("table")).toBeNull();
      expect(view.container.textContent).toContain(text);
      expect(view.container.textContent).not.toContain("No matches");
      expect(view.container.textContent).not.toContain("No leave records yet");

      await view.unmount();
    }
  );

  test("a list without any request keeps its own words", async () => {
    const view = await mount({ rows: [] });
    expect(view.container.textContent).toContain("No leave records yet.");
    await view.rerender({ filtersActive: true, rows: [] });
    expect(view.container.textContent).toContain("No matches. Adjust or clear filters.");

    await view.unmount();
  });

  test("dates and stage are short in the table and whole where they are asked for", async () => {
    setSystemTime(new Date("2026-11-01T09:00:00+05:30"));
    const view = await mount({});
    const row = [...view.container.querySelectorAll("tbody tr")].find((candidate) =>
      candidate.textContent.includes("Ojas Kapoor")
    );
    expect(row.querySelector('[title="09/11/2026 – 10/11/2026"]').textContent).toBe("9 – 10 Nov");
    expect(
      row.querySelector('[title="Waiting for head approval (Bhavesh Mehta)"]').textContent
    ).toBe("Waits for Bhavesh M.");
    expect(waitingSection(view.container).textContent).toContain("12 Nov");

    await view.unmount();
  });
});

describe("LeaveView table", () => {
  test("a request for every stage keeps one approve button and the rest under More", async () => {
    const calls = [];
    const decideLeave = (args) => {
      calls.push(args);
      return Promise.resolve();
    };
    const everyStage = { ...ROWS[0], canApproveFinal: true, canApproveHead: true };
    const view = await mount({ decideLeave, rows: [everyStage] });

    expect(
      view.container.querySelector('button[aria-label="Approve (Head) for Gauri Deshpande"]')
        ?.textContent
    ).toBe("Approve (Head)");
    expect(await openMenu(view, "Gauri Deshpande")).toEqual([
      "Approve (HR)",
      "Approve (Final Authority)",
      "Edit",
      "Reject",
      "Delete",
    ]);
    await click(
      document.querySelector('[role="menuitem"][aria-label="Reject for Gauri Deshpande"]')
    );
    expect(calls).toEqual([{ leaveId: "leave-hr", status: "Rejected" }]);
    expect(
      view.container
        .querySelector('button[aria-label="More actions for leave for Gauri Deshpande"]')
        ?.getAttribute("aria-expanded")
    ).toBe("false");

    await view.unmount();
  });

  test("staff who do not manage leave can edit only their own pending request", async () => {
    const view = await mount({
      access: { roles: ["Sales"], staffId: "staff-ojas" },
      has: noPermissions,
      rows: ROWS.slice(2).map((row) => ({
        ...row,
        canDelete: false,
        canEdit: row.staffId === "staff-ojas" && row.status === "Pending",
      })),
    });
    const rows = [...view.container.querySelectorAll("tbody tr")];

    expect(rows.map((row) => row.querySelectorAll("button").length > 0)).toEqual([false, true]);
    expect(view.container.querySelector('[aria-label^="More actions"]')).toBeNull();
    expect(
      view.container.querySelector('table button[aria-label="Edit leave for Ojas Kapoor"]')
    ).not.toBeNull();

    await view.unmount();
  });

  test("merges the review columns into one Progress column", async () => {
    const view = await mount({});
    const headers = [...view.container.querySelectorAll("th")].map((th) => th.textContent.trim());

    expect(headers).toContain("Progress");
    expect(headers).not.toContain("Head Review");
    expect(headers).not.toContain("HR Review");
    expect(
      view.container.querySelector(
        'table [data-slot="portal-badge"][aria-label*="leave approval required"]'
      )
    ).not.toBeNull();

    await view.unmount();
  });

  test("Delete sits under More and still goes through the delete confirmation", async () => {
    const deleteCalls = [];
    const removeLeave = async () => undefined;
    const deleteItem = (...args) => {
      deleteCalls.push(args);
    };
    const view = await mount({ deleteItem, removeLeave });

    expect(
      view.container.querySelector('button[aria-label="Delete leave for Aarti Kulkarni"]')
    ).toBeNull();
    const more = view.container.querySelector(
      'button[aria-label="More actions for leave for Aarti Kulkarni"]'
    );
    expect(more?.getAttribute("aria-haspopup")).toBe("menu");

    await openMenu(view, "Aarti Kulkarni");
    const deleteItemButton = document.querySelector(
      '[role="menuitem"][aria-label="Delete leave for Aarti Kulkarni"]'
    );
    expect(deleteItemButton).not.toBeNull();
    await click(deleteItemButton);

    expect(deleteCalls).toEqual([
      [
        "leave for Aarti Kulkarni",
        removeLeave,
        { leaveId: "leave-away" },
        {
          confirmMessage:
            "Delete approved Casual leave for Aarti Kulkarni, 05/11/2026 – 06/11/2026? The days go back to their leave balance. This cannot be undone.",
        },
      ],
    ]);

    await view.unmount();
  });
});

describe("LeaveView away today", () => {
  test("uses the India date at 00:30 IST", async () => {
    // 00:30 IST on 5 Nov is still 4 Nov in UTC.
    setSystemTime(new Date("2026-11-05T00:30:00+05:30"));
    const view = await mount({});

    expect(view.container.textContent).toContain("Away today · Aarti Kulkarni");

    await view.unmount();
  });
});
