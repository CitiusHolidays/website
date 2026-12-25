import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import {
  click,
  closePage,
  closeTestBrowser,
  endPage,
  openListPage,
  openTestBrowser,
  press,
  server,
  showEveryColumn,
  until,
} from "./recordListTestPage";

const LEAVE = {
  canApproveFinal: false,
  canApproveHead: true,
  canApproveHr: false,
  canReject: true,
  department: "Sales",
  endDate: "2026-12-29",
  headApproverName: "Meera Rao",
  headReviewerRole: "Sales Head",
  headReviewStatus: "Pending",
  id: "leave-1",
  leaveType: "Casual",
  reason: "Family function",
  staffId: "staff-9",
  staffName: "Asha Mills",
  startDate: "2026-12-28",
  status: "Pending",
};
const INVOICE = {
  balanceAmount: 45_000,
  clientName: "Acme",
  dueDate: "2026-12-01",
  expectedAmount: 60_000,
  id: "invoice-1",
  invoiceNumber: "CIT/26/0042",
  jobCardId: "job-1",
  jobCode: "JC-101",
  receivedAmount: 15_000,
  status: "Overdue",
};
const HR = ["HR"];

beforeAll(openTestBrowser);
afterAll(closeTestBrowser);
afterEach(endPage);
beforeEach(() => {
  server.pages = {};
  server.reads = {
    "crm/finance:getInvoiceListRow": ({ invoiceId }) => (invoiceId === INVOICE.id ? INVOICE : null),
    "crm/leave:getListRow": ({ leaveId }) => (leaveId === LEAVE.id ? LEAVE : null),
  };
  server.onCall = () => undefined;
});

const openLeave = (roles, id = LEAVE.id) =>
  openListPage({
    path: "/portal/employees-on-leave",
    roles,
    search: `?open=leave&id=${id}`,
    view: "employees-on-leave",
  });

const openInvoice = (roles, id = INVOICE.id) =>
  openListPage({
    path: "/portal/finance",
    roles,
    search: `?open=invoice&id=${id}`,
    view: "finance",
  });

const commands = () => server.calls.filter(({ name }) => name === "crm/leave:decide");

test("A leave notice opens the request with its decision, though the list has not loaded it", async () => {
  const page = await openLeave(HR);
  expect(page.heading()).toBe("Asha Mills");
  expect(page.drawer().textContent).toContain("Family function");
  // No form with Save and Cancel over it.
  expect(page.workspace.modal).toBeFalsy();
  const approve = page.button("Approve (Head)", page.drawer());
  expect(approve).toBeDefined();
  await click(approve);
  expect(commands()).toEqual([
    { args: { leaveId: "leave-1", status: "Approved" }, name: "crm/leave:decide" },
  ]);
});

test("A person who may not decide it sees the request without the decision", async () => {
  server.reads["crm/leave:getListRow"] = () => ({
    ...LEAVE,
    canApproveHead: false,
    canReject: false,
  });
  const page = await openLeave(["Sales"]);
  expect(page.heading()).toBe("Asha Mills");
  expect(page.drawer().textContent).not.toContain("Approve (");
  expect(page.button("Edit leave", page.drawer())).toBeUndefined();
});

test("A request that is gone or closed to this person says so", async () => {
  const page = await openLeave(["Sales"], "leave-gone");
  expect(page.drawer().textContent).toContain("leave request");
  expect(page.drawer().textContent).not.toContain("Asha Mills");
});

test("An invoice link opens that invoice on Finance, though the list has not loaded it", async () => {
  const page = await openInvoice(["Accounts Head"]);
  expect(page.heading()).toBe("CIT/26/0042");
  const { textContent } = page.drawer();
  expect(textContent).toContain("Acme");
  expect(textContent).toContain("45,000");
  expect(page.drawer().querySelector('a[href="/portal/job-cards/job-1"]')).not.toBeNull();
  expect(page.button("Edit invoice", page.drawer())).toBeDefined();
});

test("The link works from Finance itself, where only the address changes", async () => {
  const page = await openListPage({
    path: "/portal/finance",
    roles: ["Accounts"],
    view: "finance",
  });
  expect(page.drawer()).toBeNull();
  // What a link to the page one is already on does: a new history entry, and the page draws again.
  window.history.pushState(null, "", `/portal/finance?open=invoice&id=${INVOICE.id}`);
  page.redraw();
  await until(() => page.drawer());
  expect(page.heading()).toBe("CIT/26/0042");
});

test("Who may only read Finance gets the invoice without Edit", async () => {
  const page = await openInvoice(["Operations Head"]);
  expect(page.heading()).toBe("CIT/26/0042");
  expect(page.button("Edit invoice", page.drawer())).toBeUndefined();
});

const JOB_CARD_ADDRESS = "/portal/job-cards/job-1";
const QUERY = {
  attachments: [],
  batchingNotes: "",
  clientName: "Acme",
  contractingStatus: "Order Confirmed",
  createdAt: "2026-10-01T09:00:00.000Z",
  destination: "Bali",
  id: "q-1",
  jobCardCode: "JC-101",
  jobCardId: "job-1",
  leadStage: "Confirmed",
  notes: "",
  paxCount: 20,
  proposalDocument: null,
  proposalPreview: null,
  queryCode: "Q-1",
  queryType: "MICE",
  salesStatus: "Order Confirmed",
  ticketingScope: "Not required",
};

const jobCardIn = (scope) => ({
  code: scope.textContent.includes("JC-101"),
  links: [
    ...new Set(
      [...scope.querySelectorAll('a[href*="job-cards"]')].map((link) => link.getAttribute("href"))
    ),
  ],
});

test("A query's Job Card opens the Job Card, from its drawer and its row, for who may open one", async () => {
  server.pages = { "crm/queries:listPage": [QUERY] };
  server.reads["crm/queries:getDetail"] = () => QUERY;
  const jobCardLinks = async (roles) => {
    const page = await openListPage({
      path: "/portal/queries",
      roles,
      search: "?open=query&id=q-1",
      view: "queries",
    });
    const inDrawer = jobCardIn(page.drawer());
    await press("Escape");
    await showEveryColumn(page);
    const found = [inDrawer, jobCardIn(page.main)];
    await closePage();
    return found;
  };
  const linked = { code: true, links: [JOB_CARD_ADDRESS] };
  const plain = { code: true, links: [] };
  expect(await jobCardLinks(["Contracting"])).toEqual([linked, linked]);
  expect(await jobCardLinks(["Sales"])).toEqual([plain, plain]);
});
