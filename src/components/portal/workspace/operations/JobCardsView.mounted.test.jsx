import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { questionIsIn, until } from "@/components/portal/portalTestWaits";
import { drawBothRowLayouts } from "@/components/portal/rowLayoutTestDom";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { installPortalDom } from "../officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citiusholidays.com/portal/job-cards");
const noop = () => undefined;

let createRoot;
let JobCardsView;
let PortalConfirmProvider;
let PortalToastProvider;
let unmount = noop;

beforeAll(async () => {
  [{ createRoot }, { JobCardsView }, { PortalConfirmProvider }, { PortalToastProvider }] =
    await Promise.all([
      import("react-dom/client"),
      import("./JobCardsView"),
      import("@/components/portal/PortalConfirmDialog"),
      import("@/components/portal/PortalToast"),
    ]);
});
afterEach(async () => {
  await unmount();
  window.localStorage.clear();
});
afterAll(() => dom.window.close());

const DAY_MS = 86_400_000;
/** The viewer's own date, some days from now. */
function localDay(days) {
  const date = new Date(Date.now() + days * DAY_MS);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

const JOB = {
  clientName: "Dakshin Cement Works Dealers Meet",
  confirmedPax: 295,
  contractingOwnerName: "Aslam Contractor",
  createdAt: "2026-12-01T08:00:00.000Z",
  destination: "Singapore",
  id: "job-1",
  jobCode: "JC/AB/096/26-27",
  lastEditedAt: "2026-12-05T08:00:00.000Z",
  lastEditedByName: "Tapan Mukherjee",
  operationsOwnerName: "Farhan Qureshi",
  status: "In Operations",
  ticketingOwnerName: "Neha Gokhale",
  tourManagerName: "Omkar Sawant",
  travelBatchCount: 2,
  travelEndDate: localDay(12),
  travelStartDate: localDay(9),
};
const MANAGER = { permissions: [P.MANAGE_JOB_CARDS], roles: ["Directors"] };

async function mount({ job = {}, permissions = [], roles = ["Finance"], ...props } = {}) {
  const opened = [];
  const statuses = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <JobCardsView
            access={{ allowed: true, permissions, roles }}
            deleteItem={noop}
            openModal={(...args) => opened.push(args)}
            removeJobCard={noop}
            rows={[{ ...JOB, ...job }]}
            updateJobStatus={(args) => statuses.push(args)}
            {...props}
          />
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await drawBothRowLayouts();
  return {
    cards: container.querySelector(".portal-record-cards"),
    container,
    headers: [...container.querySelectorAll("th")].map((cell) => cell.textContent.trim()),
    opened,
    row: container.querySelector("tbody tr"),
    statuses,
  };
}

const click = (node) =>
  act(async () => {
    node.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

async function menuOf(row) {
  await click(row.querySelector('[aria-label="More actions for JC/AB/096/26-27"]'));
  return [...document.querySelectorAll('[role="menuitem"]')];
}

const words = (nodes) => nodes.map((node) => node.textContent.trim());

describe("Job Cards list", () => {
  test("Shows nine columns, one fact each, with the days to go beside the start", async () => {
    const { headers, row } = await mount();
    expect(headers).toEqual([
      "Job code",
      "Client",
      "Destination",
      "Travel dates",
      "Status",
      "Pax",
      "Ops owner",
      "Tour Manager",
      "Action",
    ]);
    for (const fact of ["In 9 days", "295", "Farhan Qureshi", "Omkar Sawant"]) {
      expect(row.textContent).toContain(fact);
    }
    expect(row.textContent).not.toContain("Aslam Contractor");
  });

  test("Client, destination, dates and owners are short, each with its whole text", async () => {
    const { row } = await mount({
      job: {
        destination: "Kochi, Munnar & Kumarakom, Kerala",
        travelEndDate: "2090-02-25",
        travelStartDate: "2090-02-20",
      },
    });
    const cells = [...row.querySelectorAll("td")];
    const seen = cells.map((cell) => {
      const copy = cell.cloneNode(true);
      for (const hidden of copy.querySelectorAll(".sr-only")) {
        hidden.remove();
      }
      return copy.textContent;
    });
    expect(seen.slice(1, 4)).toEqual([JOB.clientName, "Kochi +2", "20 – 25 Feb 2090"]);
    expect(seen.slice(6, 8)).toEqual(["Farhan Q.", "Omkar S."]);
    const titles = [...row.querySelectorAll("td [title]")].map((node) => node.title);
    for (const whole of [
      JOB.clientName,
      "Kochi, Munnar & Kumarakom, Kerala",
      "20/02/2090 – 25/02/2090",
      "Farhan Qureshi",
      "Omkar Sawant",
    ]) {
      expect(titles).toContain(whole);
      expect(row.textContent).toContain(whole);
    }
  });

  test.each([
    [9, 12, "In 9 days"],
    [30, 33, "In 30 days"],
    [31, 33, null],
    [1, 3, "Tomorrow"],
    [0, 3, "Today"],
    [-1, 3, "Travelling"],
    [-9, -3, "Ended"],
  ])("A trip from day %i to day %i is marked %s", async (from, to, mark) => {
    const { row } = await mount({
      job: { travelEndDate: localDay(to), travelStartDate: localDay(from) },
    });
    const dates = row.querySelectorAll("td")[3].textContent;
    if (mark) {
      expect(dates).toEndWith(mark);
    } else {
      expect(dates).not.toContain("In ");
    }
  });

  describe("Cleanups after a deletion", () => {
    const cleanup = (id, status) => ({
      deletedCount: 15,
      id,
      jobCardId: id,
      jobCode: `JC/${id}`,
      lastProgressAt: 1,
      stage: "travellers",
      stageCounts: [],
      stalled: status === "stalled",
      startedAt: 1,
      status: status === "stalled" ? "running" : status,
    });
    const lines = () =>
      [...document.querySelectorAll('[aria-label="Job card deletion progress"] [role="status"]')]
        .map((line) => line.querySelector(".font-semibold").textContent)
        .join(" ");
    const closeOf = (id) =>
      document.querySelector(`button[aria-label="Close: cleanup for JC/${id} finished"]`);

    test("Only a finished one can be closed", async () => {
      for (const status of ["running", "stalled", "failed"]) {
        // biome-ignore lint/performance/noAwaitInLoops: one page at a time.
        await mount({ jobCardDeletionOperations: [cleanup("a", status)] });
        expect(lines()).toBe("JC/a");
        expect(closeOf("a")).toBeNull();
        await unmount();
      }
    });

    test("A closed one stays away on this device, and focus goes to the next, then the list", async () => {
      const jobCardDeletionOperations = [
        cleanup("a", "complete"),
        cleanup("b", "failed"),
        cleanup("c", "complete"),
      ];
      await mount({ jobCardDeletionOperations });
      await click(closeOf("a"));
      expect(lines()).toBe("JC/b JC/c");
      expect(document.activeElement).toBe(closeOf("c"));
      await click(closeOf("c"));
      expect(lines()).toBe("JC/b");
      expect(document.activeElement.getAttribute("aria-label")).toBe("Job Cards list");
      await unmount();
      await mount({
        jobCardDeletionOperations: [...jobCardDeletionOperations, cleanup("d", "complete")],
      });
      expect(lines()).toBe("JC/b JC/d");
    });

    test("Closing never hides a cleanup that needs someone behind the limit of three", async () => {
      const finished = ["a", "b", "c"].map((id) => cleanup(id, "complete"));
      await mount({ jobCardDeletionOperations: [...finished, cleanup("d", "failed")] });
      await click(closeOf("a"));
      expect(lines()).toBe("JC/b JC/c JC/d");
    });
  });

  test("The row is one link to the Job Card's page, and Space follows it", async () => {
    const { cards, row } = await mount();
    const links = row.querySelectorAll('a[href="/portal/job-cards/job-1"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("aria-label")).toBe("Open JC/AB/096/26-27");
    expect(cards.querySelectorAll('a[href="/portal/job-cards/job-1"]')).toHaveLength(1);

    let followed = 0;
    links[0].addEventListener("click", (event) => {
      followed += 1;
      event.preventDefault();
    });
    await act(async () =>
      links[0].dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: " " })
      )
    );
    await click(row.querySelectorAll("td")[1]);
    expect(followed).toBe(2);
  });

  test("The row asks for the first missing owner this person may assign", async () => {
    const missing = { contractingOwnerName: "", ticketingOwnerName: "" };
    const manager = await mount({ job: missing, ...MANAGER });
    await click(manager.row.querySelector('button[title="Assign Contracting"]'));
    // With whom each card had, so that the server can tell of a colleague who chose somebody meanwhile.
    const seen = { _owners: { "job-1": "" }, jobCardId: "job-1" };
    expect(manager.opened).toEqual([["assignContractingOwner", seen]]);
    expect(words(await menuOf(manager.row))).not.toContain("Assign Contracting");
    await unmount();

    const ticketing = await mount({ job: missing, roles: ["Head of Ticketing"] });
    expect(ticketing.row.querySelector('button[title="Assign Ticketing"]')).not.toBeNull();
    await unmount();

    const viewer = await mount({ job: missing });
    expect(viewer.row.querySelector('button[title^="Assign"]')).toBeNull();
    await unmount();

    const closed = await mount({ job: { ...missing, status: "Closed" }, ...MANAGER });
    expect(closed.row.querySelector('button[title^="Assign"]')).toBeNull();
    expect(closed.row.hasAttribute("data-attention")).toBe(false);
  });

  test("The menu keeps every action in groups, with Delete last and apart", async () => {
    const { row, statuses } = await mount({ job: { hasCollaborators: true }, ...MANAGER });
    const items = await menuOf(row);
    expect(words(items)).toEqual([
      "Files",
      "Copy job card code",
      "Edit",
      "Assign Contracting",
      "Assign Ops",
      "Assign Ticketing",
      "Share",
      "Unshare",
      "Add Travel Batch",
      "Move to Ready for Departure",
      "Internal tour report",
      "Earlier team notes",
      "Traveller feedback",
      "Delete",
    ]);
    expect(words(items.filter((item) => item.hasAttribute("data-apart")))).toEqual([
      "Assign Contracting",
      "Add Travel Batch",
      "Internal tour report",
      "Delete",
    ]);
    expect(items[10].getAttribute("href")).toBe(
      "/portal/post-tour-feedback?jobCardId=job-1&view=report"
    );
    await click(items[9]);
    expect(statuses).toEqual([{ jobCardId: "job-1", status: "Ready for Departure" }]);
  });

  test("Accounts is shown sharing only on a Job Card they hold", async () => {
    const sharing = async (canEdit) => {
      const { row } = await mount({
        job: { canEdit, hasCollaborators: true },
        permissions: getPermissionsForRoles(["Accounts"]),
        roles: ["Accounts"],
      });
      const shown = words(await menuOf(row)).filter((word) => word.endsWith("hare"));
      await unmount();
      return shown;
    };
    expect(await sharing(false)).toEqual([]);
    expect(await sharing(true)).toEqual(["Share", "Unshare"]);
  });

  test("The status only moves forward, and the menu says where to", async () => {
    const open = await mount({ job: { status: "Open" }, ...MANAGER });
    const move = (await menuOf(open.row)).find((item) =>
      item.textContent.trim().startsWith("Move to")
    );
    expect(move.textContent.trim()).toBe("Move to In Operations");
    await click(move);
    expect(open.statuses).toEqual([{ jobCardId: "job-1", status: "In Operations" }]);
    await unmount();
    const closed = await mount({ job: { status: "Closed" }, ...MANAGER });
    expect(words(await menuOf(closed.row)).filter((word) => word.startsWith("Move to"))).toEqual(
      []
    );
  });

  test("Closing a finished tour is asked first", async () => {
    const touring = await mount({ job: { status: "On Tour" }, ...MANAGER });
    const close = (await menuOf(touring.row)).find(
      (item) => item.textContent.trim() === "Move to Closed"
    );
    await click(close);
    // The question waits for the menu to be gone.
    await until(questionIsIn);
    expect(document.querySelector('[data-testid="portal-confirm-dialog"]').textContent).toContain(
      "leaves the active tours"
    );
    expect(touring.statuses).toEqual([]);
    await click(document.querySelector('[data-testid="portal-confirm-submit"]'));
    expect(touring.statuses).toEqual([{ jobCardId: "job-1", status: "Closed" }]);
  });

  /** A row whose move stays in flight until the test ends it. */
  async function moving(status, label) {
    const calls = [];
    const updateJobStatus = (args) => {
      const deferred = Promise.withResolvers();
      calls.push({ args, ...deferred });
      return deferred.promise;
    };
    const page = await mount({ job: { status }, updateJobStatus, ...MANAGER });
    const move = async () => {
      const item = (await menuOf(page.row)).find((entry) => entry.textContent.trim() === label);
      await click(item);
    };
    await move();
    return { ...page, calls, move };
  }
  const pageSays = (text) => () => document.body.textContent.includes(text);
  const isMoving = ({ cards, row }) => {
    const says = [cards, row].map((record) => record.textContent.includes("Moving…"));
    const dim = document.querySelectorAll("tr.portal-saving, .portal-record-cards .portal-saving");
    expect(dim).toHaveLength(says.filter(Boolean).length);
    return says;
  };

  test.each([
    ["Open", "In Operations"],
    ["In Operations", "Ready for Departure"],
    ["Ready for Departure", "On Tour"],
  ])("A move from %s shows that it is running, then says what it did", async (from, to) => {
    const page = await moving(from, `Move to ${to}`);
    expect(page.calls.map(({ args }) => args)).toEqual([{ jobCardId: "job-1", status: to }]);
    expect(isMoving(page)).toEqual([true, true]);
    expect(pageSays("moved to")()).toBe(false);
    await act(async () => page.calls[0].resolve());
    await until(pageSays(`JC/AB/096/26-27 moved to ${to}.`));
    expect(isMoving(page)).toEqual([false, false]);
  });

  test("A refused move says why, and can be tried again", async () => {
    const page = await moving("In Operations", "Move to Ready for Departure");
    const refusal = "Only heads can update status";
    await act(async () => page.calls[0].reject(Object.assign(new Error("x"), { data: refusal })));
    await until(pageSays(refusal));
    expect(pageSays("moved to")()).toBe(false);
    expect(isMoving(page)).toEqual([false, false]);
    await page.move();
    expect(page.calls).toHaveLength(2);
    await act(async () => page.calls[1].resolve());
  });

  test("The question about closing shows the wait and a refusal, and stays until it is done", async () => {
    const question = () => document.querySelector('[data-testid="portal-confirm-dialog"]');
    const submit = () => question()?.querySelector('[data-testid="portal-confirm-submit"]');
    const page = await moving("On Tour", "Move to Closed");
    await until(submit);
    await click(submit());
    expect(submit().disabled).toBe(true);
    expect(submit().textContent).toBe("Close Job Card…");
    expect(page.row.textContent).not.toContain("Moving…");
    expect(page.cards.textContent).not.toContain("Moving…");
    expect(page.row.className).toContain("portal-saving");
    const refusal = "The tour report is still open";
    await act(async () => page.calls[0].reject(Object.assign(new Error("x"), { data: refusal })));
    await until(() => question().textContent.includes(refusal));
    expect(submit().disabled).toBe(false);
    await click(submit());
    expect(page.calls.map(({ args }) => args.status)).toEqual(["Closed", "Closed"]);
    await act(async () => page.calls[1].resolve());
    await until(pageSays("JC/AB/096/26-27 moved to Closed."));
    await until(() => !question());
  });

  test("Staff who may only view get the files, the code and the feedback pages", async () => {
    const { row } = await mount();
    expect(words(await menuOf(row))).toEqual([
      "Files",
      "Copy job card code",
      "Internal tour report",
      "Earlier team notes",
      "Traveller feedback",
    ]);
  });
});
