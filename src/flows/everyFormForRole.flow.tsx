import { api } from "@convex/_generated/api";
import { ALL_ROLES } from "@convex/crm/lib/rolePolicy";
import type { Company } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { compareWithRecord } from "@convex/everyFunction/record.fixture";
import { isRuntimeString } from "@convex/lib/runtimeValues";
import { fromAny } from "@total-typescript/shoehorn";
import { canAccessPortalRoute } from "@/lib/portal/portalRouteManifest";
import {
  type AppPage,
  front,
  isOff,
  nameOf,
  openAppPage,
  press,
  sharedCompany,
} from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { FORM_NAMES } from "./formNames";
import {
  type OperationsCompany,
  openOperationsCompany,
  sharedOperationsCompany,
  typeAWrongYear,
} from "./operationsCompany";
import { operationsPage, tripPage } from "./operationsPage";
import { onceStill, pause } from "./stillness";

/**
 * Every form a role can open, opened the way staff do, with what it offers that role: each field, its
 * needed mark, what it holds, its choices and the buttons. A field, a choice or a whole form that is
 * gone for one role, or came to one, is another line in the record.
 */
type Place = Omit<AppPage, "who"> & { press?: readonly (RegExp | string)[] };

/** The menu of the record in front, or of the page where none is open. */
const MORE = /^More actions for/;
const INVITE = /^Invite/;
const jobCard = () => import("@/app/portal/job-cards/[jobCardId]/page");
const approvals = () => import("@/app/portal/approvals/page");
const expenses = () => import("@/app/portal/expenses/page");
const finance = () => import("@/app/portal/finance/page");
const flights = () => import("@/app/portal/flights/page");
const leave = () => import("@/app/portal/employees-on-leave/page");
const leads = () => import("@/app/portal/inbound-leads/page");
const office = () => import("@/app/portal/office-check-in/page");
const proposals = () => import("@/app/portal/proposals/page");
const queries = () => import("@/app/portal/queries/page");
const seats = () => import("@/app/portal/seat-allocation/page");
const settings = () => import("@/app/portal/settings/page");
const tickets = () => import("@/app/portal/tickets/page");
const travel = () => import("@/app/portal/travel-schedule/page");

const formsOf = ({ ids, orders }: Company) => {
  const record = (page: Place["page"], path: string, kind: string, id: string | undefined) => ({
    address: `/portal/${path}?open=${kind}&id=${id}`,
    page,
  });
  const order = (name: keyof typeof orders) =>
    record(queries, "queries", "query", orders[name].queryId);
  const proposal = record(proposals, "proposals", "proposal", orders.offered.proposalId);
  const card = {
    address: `/portal/job-cards/${ids.jobCardId}`,
    page: jobCard,
    params: { jobCardId: String(ids.jobCardId) },
  };
  const app = (part: string) => ({
    ...card,
    address: `${card.address}?tab=app&part=${part}&full=1`,
  });
  const claim = (id: string) => record(expenses, "expenses", "expense", id);
  const ticketing = {
    address: "/portal/ticketing",
    page: () => import("@/app/portal/ticketing/page"),
  };
  const checkIns = { address: "/portal/office-check-in", page: office };
  return {
    "a claim Finance sends back": {
      ...claim(ids.approvedExpenseId),
      press: [MORE, "Finance reject"],
    },
    "a claim the manager sends back": {
      ...claim(ids.sentExpenseId),
      press: [MORE, "Manager reject"],
    },
    "a contact for travellers": { ...app("contacts"), press: ["Add a contact"] },
    "a correction of office times": { ...checkIns, press: ["Open Sales", "Correct times"] },
    "a correction of office times, deleted": {
      ...checkIns,
      press: ["Open Sales", "Delete session"],
    },
    "a Job Card": { ...card, press: [MORE, "Edit"] },
    "a Job Card shared": { ...card, press: [MORE, "Share"] },
    "a Job Card, its contracting contact": { ...card, press: [MORE, "Assign Contracting"] },
    "a Job Card, its files": { ...card, press: [MORE, "Files"] },
    "a Job Card, its Operations contact": { ...card, press: [MORE, "Assign Ops"] },
    "a Job Card, its ticketing contact": { ...card, press: [MORE, "Assign Ticketing"] },
    "a lead": record(leads, "inbound-leads", "inboundIntent", ids.intentId),
    "a message to travellers": app("announcements"),
    "a new expense": { address: "/portal/expenses", page: expenses, press: ["Add Expense"] },
    "a new invite": { ...app("invites"), press: [INVITE] },
    "a new leave": {
      address: "/portal/employees-on-leave",
      page: leave,
      press: ["Record Leave"],
    },
    "a new PNR": { address: "/portal/flights", page: flights, press: ["Add PNR"] },
    "a new payment link": {
      ...record(finance, "finance", "invoice", ids.invoiceId),
      press: ["New link"],
    },
    "a new proposal": { address: "/portal/proposals", page: proposals, press: ["New Proposal"] },
    "a new query": { address: "/portal/queries", page: queries, press: ["New Query"] },
    "a new seat": { address: "/portal/seat-allocation", page: seats, press: ["Add seat"] },
    "a new ticket": { address: "/portal/tickets", page: tickets, press: ["Issue Ticket"] },
    "a new travel series": { ...card, press: [MORE, "Add Travel Batch"] },
    "a PNR": { ...record(flights, "flights", "pnr", ids.pnrId), press: ["Edit PNR"] },
    "a payment to look at": {
      address: "/portal/payment-review",
      page: () => import("@/app/portal/payment-review/page"),
      press: ["Open Wrong amount paid, Kailash"],
    },
    "a proposal": { ...proposal, press: [MORE, "Edit proposal"] },
    "a proposal, a colleague invited": { ...proposal, press: [MORE, "Invite Contracting"] },
    "a proposal, its files": { ...proposal, press: [MORE, "Files"] },
    "a query": { ...order("asked"), press: [MORE, "Edit query"] },
    "a query, its files": { ...order("asked"), press: [MORE, "Files"] },
    "a query, its itinerary": { ...order("asked"), press: [MORE, "Reference Itinerary"] },
    "a query, its progress": { ...order("asked"), press: [MORE, "Contracting status"] },
    "a query, its teams": { ...order("asked"), press: [MORE, "Assign teams"] },
    "a query, the Sales Decision": {
      address: "/portal/queries",
      page: queries,
      press: ["Sales Decision"],
    },
    "a request sent back": {
      ...record(approvals, "approvals", "approval", ids.approvalId),
      press: [MORE, "Reject"],
    },
    "a request with a question": {
      ...record(approvals, "approvals", "approval", ids.approvalId),
      press: [MORE, "Request Details"],
    },
    "a seat": {
      ...record(seats, "seat-allocation", "seat", ids.seatAllocationId),
      press: ["Edit seat"],
    },
    "a ticket": { ...record(tickets, "tickets", "ticket", ids.ticketId), press: ["Edit ticket"] },
    "an expense": { ...claim(ids.splitExpenseId), press: [MORE, "Edit expense"] },
    "an invoice": {
      ...record(finance, "finance", "invoice", ids.invoiceId),
      press: ["Edit invoice"],
    },
    "an office": { ...checkIns, press: ["Office setup", "Edit Pune"] },
    "flights brought in": {
      address: "/portal/flights",
      page: flights,
      press: ["More", "Import Flights"],
    },
    "flights taken out": {
      address: "/portal/flights",
      page: flights,
      press: ["More", "Export Flights"],
    },
    "passengers brought in": { ...ticketing, press: ["More", "Import Passengers"] },
    "passengers taken out": { ...ticketing, press: ["More", "Export Passengers"] },
    "somebody new on the staff": {
      address: "/portal/settings",
      page: settings,
      press: ["Add Staff"],
    },
    "somebody on the staff": { address: "/portal/settings", page: settings, press: ["Edit"] },
    "somebody's leave": {
      ...record(leave, "employees-on-leave", "leave", ids.leaveId),
      press: [MORE, "Edit leave"],
    },
    "somebody's travel": {
      ...record(travel, "travel-schedule", "trip", ids.travelId),
      press: ["Edit trip"],
    },
    "trip access given back": { ...app("invites"), press: ["Give back: Name not recorded"] },
    "trip access taken away": { ...app("invites"), press: ["Take access away: Organizer"] },
  } satisfies Record<string, Place>;
};

const WRONG_YEAR = "Operations, the dates of a passport";
/** The forms beside a trip of Operations. */
const operationsFormsOf = (company: OperationsCompany) => {
  const { files, ids } = company;
  const beside = (kind: string, id?: string) => tripPage(company, "", kind, id);
  return {
    "Operations, a child": beside("person", ids.childId),
    "Operations, a hotel": beside("hotel", ids.hotelId),
    "Operations, a manager from outside": operationsPage(
      "managers",
      "",
      `manager.profile.${ids.externalProfileId}`
    ),
    "Operations, a new group": beside("group", "new"),
    "Operations, a new hotel": beside("hotel", "new"),
    "Operations, a new manager from outside": operationsPage("managers", "", "manager.profile.new"),
    "Operations, a new passport": beside("expiry", `new.${ids.companionId}`),
    "Operations, a new person": beside("add"),
    "Operations, a passport in doubt": beside("doubt", files.stranger),
    "Operations, a passport to compare": beside("compare", ids.companionId),
    "Operations, a sheet brought in": operationsPage("people", "", "bringIn.people"),
    "Operations, an adult": beside("person", ids.travellerId),
    "Operations, the children": beside("children"),
    [WRONG_YEAR]: beside("expiry", `wrong.${ids.companionId}`),
    "Operations, the group": beside("group", ids.travelBatchId),
    "Operations, the rooms": beside("rooms"),
    "Operations, the sheets": beside("sheets"),
    "Operations, the tour manager": beside("tourManager"),
    "Operations, the visas": beside("visas"),
  } satisfies Record<string, Place>;
};

const PRESSED = "button, a, [role=menuitem]";
const isCalled = (name: string, wanted: RegExp | string) =>
  isRuntimeString(wanted) ? name === wanted : wanted.test(name);
const find = (wanted: RegExp | string) =>
  [...document.querySelectorAll<HTMLElement>(PRESSED)]
    .filter((each) => !isOff(each) && isCalled(nameOf(each), wanted))
    .at(-1);

const SPACES = /\s+/g;
const NEEDED = /\s*\* required$/;
const oneLine = (text: string | null | undefined) => (text ?? "").replace(SPACES, " ").trim();
/** The label's own words, without those typed in a field that stands inside it. */
function labelOf(field: HTMLElement & { labels?: NodeListOf<HTMLLabelElement> | null }) {
  const own = field.getAttribute("data-field-label") ?? field.getAttribute("aria-label");
  const copy = (field.labels?.[0] ?? field.closest("label"))?.cloneNode(true);
  if (own || !(copy instanceof HTMLElement)) {
    return oneLine(own);
  }
  for (const inner of copy.querySelectorAll("button, input, select, textarea")) {
    inner.remove();
  }
  return oneLine(copy.textContent).replace(NEEDED, "");
}

const CALENDAR = "Open calendar picker";
const LIST = 'button[role="combobox"]';
const BOX = '[role="checkbox"]';
const FIELDS = `input:not([type="hidden"]), textarea, select, ${LIST}, ${BOX}`;
/** Of a list of people the first ones tell enough, with how many there are. */
const SHOWN_CHOICES = 12;
const few = (names: readonly string[]) =>
  [
    ...names.slice(0, SHOWN_CHOICES),
    ...(names.length > SHOWN_CHOICES ? [`${names.length} in all`] : []),
  ].join(", ");

async function choicesOf(list: HTMLElement, idle: () => boolean) {
  if (isOff(list)) {
    return "";
  }
  press(list);
  const options = () =>
    [
      ...(document
        .getElementById(list.getAttribute("aria-controls") ?? "")
        ?.querySelectorAll<HTMLElement>('[role="option"]') ?? []),
    ].map((each) => `${nameOf(each)}${isOff(each) ? " (off)" : ""}`);
  const names = (await onceStill(idle, options)).split("\n").filter(Boolean);
  press(list);
  await onceStill(idle, () => [String(list.getAttribute("aria-expanded"))]);
  return few(names);
}

/** What one field is, by what a person can see and do with it. */
async function fieldLine(field: HTMLElement, idle: () => boolean) {
  const label = labelOf(field);
  // The browser's own field behind a list or a box of ours has no name.
  if (!label || label === CALENDAR || field.getAttribute("aria-hidden") === "true") {
    return [];
  }
  const isNeeded =
    field.matches(":required, [aria-required=true]") ||
    NEEDED.test(oneLine(document.querySelector(`label[for="${field.id}"]`)?.textContent));
  const state = [isNeeded && "needed", isOff(field) && "off"].filter(Boolean);
  const mark = state.length > 0 ? ` (${state.join(", ")})` : "";
  if (field.matches(LIST)) {
    const chosen = oneLine(field.textContent);
    return [`list ${label}${mark}: ${chosen} [${await choicesOf(field, idle)}]`];
  }
  if (field.matches(BOX)) {
    return [
      `box ${label}${mark}: ${field.getAttribute("aria-checked") === "true" ? "ticked" : "empty"}`,
    ];
  }
  // SAFETY: FIELDS names fields alone, and lists and boxes of ours were answered above.
  const { type, value } = field as HTMLInputElement;
  return type === "checkbox" || type === "radio"
    ? []
    : [`${type} ${label}${mark}: ${value || "nothing yet"}`];
}

/** The way out of a form is the frame's, and differs with what lies behind it. */
const OF_THE_FRAME = /^(?:Close\b.*|Back\b.*|Cancel|Next .*|Previous .*)$/;

/** The panel in front, or the form that stands on the page itself. */
const openForm = () =>
  document.querySelector('[role="dialog"]') ? front() : document.querySelector("main form");

/** Everything a person reads in the form, with what its fields hold. */
const readIn = (open: Element) =>
  [
    nameOf(open),
    oneLine(open.textContent),
    // SAFETY: both have a value.
    ...[...open.querySelectorAll<HTMLInputElement>("input, textarea")].map(({ value }) => value),
  ].join("\n");

const REFUSED = "This is not here any more, or you may not open it.";
/** The record this form is about must be read in it: the panel covers the one it was opened over. */
function saysWhose(name: string, open: Element) {
  const entry = FORM_NAMES.get(name);
  if (!entry) {
    throw new Error(`Say in formNames.ts how the form for ${name} names its record`);
  }
  const said = readIn(open);
  if (!(said.includes(REFUSED) || isRuntimeString(entry.names) || entry.names.test(said))) {
    throw new Error(`The form for ${name} does not say whose it is (${entry.names}):\n${said}`);
  }
}

async function whatItOffers(open: Element, idle: () => boolean) {
  const lines: string[] = [];
  for (const field of open.querySelectorAll<HTMLElement>(FIELDS)) {
    // biome-ignore lint/performance/noAwaitInLoops: one list is open at a time
    lines.push(...(await fieldLine(field, idle)));
  }
  const buttons = [...open.querySelectorAll<HTMLElement>(`button:not(${LIST}):not(${BOX})`)]
    .map((each) => `${nameOf(each)}${isOff(each) ? " (off)" : ""}`)
    .filter((name) => name && name !== CALENDAR && !OF_THE_FRAME.test(name));
  return [...lines, `buttons: ${[...new Set(buttons)].join(" | ") || "none"}`];
}

const VIEW = /^\/portal\/([\w-]+)/;
const answers = <Answer,>(asked: Promise<Answer>) =>
  asked.then(
    () => true,
    () => false
  );
/** The menu and the address bar refuse a page before it is drawn. Operations says so on its pages. */
async function mayOpen(company: Company, who: string, address: string) {
  const view = VIEW.exec(address)?.[1] ?? "";
  if (view === "operations") {
    return true;
  }
  const person = company.as(who);
  const access = await person.query(api.crm.staff.getMyPortalAccess, {});
  const permissions = new Set<string>(access.permissions);
  if (!canAccessPortalRoute({ access, has: (one) => permissions.has(one), view })) {
    return false;
  }
  const isCard = address.startsWith("/portal/job-cards/");
  const jobCardId = String(company.ids.jobCardId);
  // Somebody else's Job Card is refused as a whole, and draws the page for errors.
  return !isCard || (await answers(person.query(api.crm.jobCards.getCommandCenter, { jobCardId })));
}

const NOT_OFFERED = "not offered";
const MOST_LOOKS = 50;

/** Opens the form as this person would. One who finds no button for it on the way is not offered it. */
async function offeredTo(
  name: string,
  company: Company,
  who: string,
  { press: steps = [], ...page }: Place
) {
  if (!(await mayOpen(company, who, page.address))) {
    return [NOT_OFFERED];
  }
  const { backend, close } = await openAppPage(company, { ...page, who });
  const look = () => [nameOf(document.body)];
  try {
    await onceStill(backend.idle, look);
    for (const step of steps) {
      const button = find(step);
      if (!button) {
        return [NOT_OFFERED];
      }
      const before = nameOf(document.body);
      press(button);
      for (let turn = 0; turn < MOST_LOOKS && nameOf(document.body) === before; turn += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: what opens can load code of its own
        await pause(4);
      }
      await onceStill(backend.idle, look);
    }
    const open = openForm();
    if (!open) {
      return [NOT_OFFERED];
    }
    saysWhose(name, open);
    return await whatItOffers(open, backend.idle);
  } finally {
    close();
  }
}

function everyRoleOn(name: string, open: () => Promise<{ company: Company; place: Place }>) {
  defineFlow(`Every role is offered the same as before in the form for ${name}`, () =>
    onTheMadeUpDate(async () => {
      const { company, place } = await open();
      const groups = new Map<string, string[]>();
      for (const role of ALL_ROLES) {
        // biome-ignore lint/performance/noAwaitInLoops: one person after another
        const offered = (await offeredTo(name, company, role, place)).join("\n    ");
        groups.set(offered, [...(groups.get(offered) ?? []), role]);
      }
      if (groups.size === 1 && groups.has(NOT_OFFERED)) {
        throw new Error(`Nobody finds the form for ${name}. Say how staff get to it now.`);
      }
      const text = [...groups].map(([offered, roles]) => `  ${roles.join(", ")}\n    ${offered}\n`);
      const withNames = text.join("");
      const difference = compareWithRecord("forms", new Map([[name, `${name}\n${withNames}`]]), {
        accept: "bun run test:screen-records",
        at: new URL("./records/", import.meta.url),
        // Each form has a flow of its own.
        isPart: true,
        path: "src/flows/records",
        who: "The Staff Workspace",
      });
      if (difference) {
        throw new Error(difference);
      }
    })
  );
}

/** Names the forms without their ids, so that each is a flow of its own before any company is made. */
const NOBODY = fromAny<OperationsCompany, unknown>({
  files: {},
  ids: {},
  orders: { asked: {}, offered: {} },
});
type FormName = keyof ReturnType<typeof formsOf>;
type OperationsFormName = keyof ReturnType<typeof operationsFormsOf>;
for (const name of Object.keys(formsOf(NOBODY))) {
  everyRoleOn(name, async () => {
    const company = await sharedCompany();
    return { company, place: formsOf(company)[fromAny<FormName, string>(name)] };
  });
}
for (const name of Object.keys(operationsFormsOf(NOBODY))) {
  everyRoleOn(name, async () => {
    if (name === WRONG_YEAR) {
      // A company of its own: the others go on with the passport as it was.
      const own = await openOperationsCompany();
      await typeAWrongYear(own);
      return { company: own, place: operationsFormsOf(own)[name] };
    }
    const company = await sharedOperationsCompany();
    return {
      company,
      place: operationsFormsOf(company)[fromAny<OperationsFormName, string>(name)],
    };
  });
}
