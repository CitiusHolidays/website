import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import type { StaffRole } from "@convex/crm/lib";
import { ALL_ROLES } from "@convex/crm/lib/rolePolicy";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { compareWithRecord } from "@convex/everyFunction/record.fixture";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { expect } from "vitest";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { canAccessPortalRoute, PORTAL_ROUTES } from "@/lib/portal/portalRouteManifest";
import { openAppPage } from "./flowAppPage";
import { connectFlowBackend } from "./flowBackend";
import { type OpenFlowPageOptions, openPage } from "./flowPage";
import { defineFlow } from "./flowRuntime";
import { operationsPage, tripPage } from "./operationsPage";
import { BETWEEN_LOOKS_MS, onceStill, pause } from "./stillness";

const accountOf = (name: string) => `https://auth.citius.test|${name}`;

const DAY = 86_400_000;
const CLIENT = "Journey Textiles";
/** Pages that list the trip or something on it, which its owner must find there. */
const LISTS_THE_TRIP = new Set([
  "contracting",
  "finance",
  "job-cards",
  "pipeline",
  "proposals",
  "queries",
  "ticketing",
  "tickets",
]);
const OF_THE_TRIP = /Journey|JC-0001|Q-0001|INV-1|Asha/;
/** Cement teams see only Cement clients, and this one is not. */
/** The record of the trip that opens over each list. */
const OPENS = new Map<string, keyof Awaited<ReturnType<typeof fileTrip>>>([
  ["finance", "invoice"],
  ["proposals", "proposal"],
  ["queries", "query"],
  ["ticketing", "pnr"],
  ["tickets", "ticket"],
]);
/** Every page of the Operations area, which the lists above do not open. */
const OPERATIONS = ["todo", "trips", "calendar", "hotels", "managers", "people"] as const;
/** What opens beside the trip there, whoever may open it. */
const BESIDE = ["details", "hotel", "person", "rooms", "sheets", "tickets", "tourManager", "visas"];
const seesTheTrip = (role: StaffRole) => !role.endsWith("Cement") || role === "Director Cement";

/** One trip with a record in every list, so that each page draws a row and not only its empty state. */
async function fileTrip({ db }: MutationCtx, staffId: Id<"staffUsers">, account: string) {
  const now = Date.now();
  const day = (days: number) => new Date(now + days * DAY).toISOString().slice(0, 10);
  const filed = { createdAt: now, createdBy: account, updatedAt: now };
  const dates = { travelEndDate: day(20), travelStartDate: day(15) };
  const owners = {
    contractingOwnerId: staffId,
    contractingOwnerName: "Owner",
    ticketingOwnerId: staffId,
    ticketingOwnerName: "Owner",
  };
  const queryId = await db.insert("queries", {
    ...filed,
    ...dates,
    ...owners,
    clientName: CLIENT,
    contractingStatus: "Order Confirmed",
    destination: "Baku",
    paxCount: 2,
    queryCode: "Q-0001",
    queryType: "MICE",
    salesOwnerId: staffId,
    salesStatus: "Order Confirmed",
    travelType: "International Travel",
  });
  const proposal = await db.insert("proposals", {
    ...filed,
    clientName: CLIENT,
    itinerarySummary: "Baku",
    preparedBy: account,
    proposalCode: "P-0001",
    queryId,
    sellingPrice: 80_000,
    status: "Sent",
  });
  const jobCardId = await db.insert("jobCards", {
    ...filed,
    ...dates,
    ...owners,
    clientName: CLIENT,
    confirmedPax: 2,
    destination: "Baku",
    jobCode: "JC-0001",
    operationsOwnerId: staffId,
    queryId,
    queryType: "MICE",
    status: "Open",
  });
  const travellerId = await db.insert("travellers", {
    ...filed,
    callingStatus: "Pending",
    foodPreference: "Veg",
    fullName: "Asha Rao",
    guestType: "Client",
    jobCardId,
    paymentType: "Company Paid",
    roomType: "Double",
    ticketStatus: "Pending Issue",
    visaRequired: true,
    visaStatus: "Not Started",
  });
  const visa = await db.insert("visaRecords", {
    createdAt: now,
    jobCardId,
    status: "Not Started",
    travellerId,
    updatedAt: now,
    updatedBy: account,
  });
  const hotel = await db.insert("hotels", {
    ...filed,
    city: "Baku",
    jobCardId,
    name: "Journey Hotel",
  });
  const pnrId = await db.insert("pnrs", {
    ...filed,
    airline: "Journey Air",
    issuedSeats: 0,
    jobCardId,
    pnrCode: "JRNY01",
    route: "BOM-GYD",
    status: "Active",
    totalSeats: 2,
  });
  const ticket = await db.insert("tickets", {
    ...filed,
    jobCardId,
    paymentType: "Company Paid",
    pnrId,
    ticketStatus: "Pending Issue",
    travellerId,
  });
  const invoice = await db.insert("invoices", {
    ...filed,
    balanceAmount: 500,
    dueDate: day(-1),
    expectedAmount: 700,
    hasOutstandingBalance: true,
    invoiceNumber: "INV-1",
    jobCardId,
    receivedAmount: 200,
    status: "Part Paid",
  });
  return {
    hotel,
    invoice,
    jobCard: jobCardId,
    pnr: pnrId,
    proposal,
    query: queryId,
    ticket,
    traveller: travellerId,
    visa,
  };
}

/** Waits until the page shows it: its own code and its rows come after the first drawing. */
async function appears(
  shown: () => boolean,
  deadline = performance.now() + 4000
): Promise<boolean> {
  if (shown() || performance.now() > deadline) {
    return shown();
  }
  await pause(BETWEEN_LOOKS_MS);
  return await appears(shown, deadline);
}

const hasHeading = (title: string) => () =>
  [...document.querySelectorAll("h1")].some((heading) => heading.textContent?.includes(title));
const hasTheTrip = () => OF_THE_TRIP.test(document.body.textContent ?? "");

const PRESSED = ["button", "a", "[role=tab]", "[role=switch]", "[role=menuitem]"];
const inside = (place: string) => PRESSED.map((each) => `${place} ${each}`).join(", ");
const ON_THE_PAGE = inside("main");
const IN_THE_RECORD = inside("[role=dialog]");
const ANYWHERE = inside("body");
const MORE = '[role=dialog] button[aria-label^="More actions"]';
const SPACES = /\s+/g;

const byName = (left: string, right: string) => (left < right ? -1 : 1);

const namesIn = (where: string) =>
  [
    ...new Set(
      [...document.querySelectorAll(where)].map((each) =>
        (each.getAttribute("aria-label") ?? each.textContent ?? "").replace(SPACES, " ").trim()
      )
    ),
  ]
    .filter(Boolean)
    .sort(byName);

/** The names of what this person can press, once the page is the same look after look. */
const pressable = async (idle: () => boolean, where: string) =>
  (await onceStill(idle, () => namesIn(where))).split("\n").filter(Boolean);

interface OpenedRecord extends Pick<OpenFlowPageOptions, "access" | "backend" | "view"> {
  id: string;
  kind: string;
}

const RECORD = {
  accept: "bun run test:screen-records",
  at: new URL("./records/", import.meta.url),
  // Each role has a test of its own.
  isPart: true,
  path: "src/flows/records",
  who: "The Staff Workspace",
};

/** What this person can press on a record that is opened, and in its menu. */
async function pressableOnRecord({ access, backend, id, kind, view }: OpenedRecord) {
  const address = `/portal/${view}?open=${kind}&id=${id}`;
  const page = await openPage({ access, address, backend, view });
  if (!(await appears(() => document.querySelector(IN_THE_RECORD) !== null))) {
    page.close();
    return [];
  }
  const names = await pressable(backend.idle, IN_THE_RECORD);
  const more = document.querySelector<HTMLElement>(MORE);
  if (more) {
    const before = new Set(namesIn(ANYWHERE));
    more.focus();
    more.click();
    const inMenu = (await pressable(backend.idle, ANYWHERE)).filter((name) => !before.has(name));
    names.push(...inMenu.map((name) => `More: ${name}`));
  }
  page.close();
  return names;
}

/**
 * The pages of the Operations area, the trip's own page and what opens beside it. Somebody without
 * the right to see travellers reads that, and is asked for nothing that the server would refuse.
 */
async function openOperations(
  role: StaffRole,
  person: Parameters<typeof openAppPage>[0]["as"] extends (name: string) => infer Found
    ? Found
    : never,
  trip: Awaited<ReturnType<typeof fileTrip>>,
  may: ReadonlySet<string>
) {
  const mayLook = may.has(PORTAL_PERMISSIONS.VIEW_TRAVELLERS);
  // Ticketing and tour managers see the trips and none of their hotels.
  const withoutTrip = new Set(["operations managers", "operations todo"]);
  if (!may.has(PORTAL_PERMISSIONS.VIEW_OPERATIONS)) {
    withoutTrip.add("operations hotels");
  }
  const ids = { jobCardId: trip.jobCard, travelBatchId: "" };
  const beside = BESIDE.map((kind) => {
    const id = { hotel: trip.hotel, person: trip.traveller }[kind] ?? "";
    return [`beside the trip, ${kind}`, tripPage({ ids }, role, kind, id)] as const;
  });
  const pages = [
    ...OPERATIONS.map((page) => [`operations ${page}`, operationsPage(page, role)] as const),
    ["operations trip", tripPage({ ids }, role)] as const,
    ...(mayLook && seesTheTrip(role) ? beside : []),
  ];
  const problems: string[] = [];
  const buttons: string[] = [];
  for (const [name, page] of pages) {
    // biome-ignore lint/performance/noAwaitInLoops: one page after another
    const { backend, close } = await openAppPage({ as: () => person }, page);
    const isBeside = name.startsWith("beside");
    const where = isBeside ? IN_THE_RECORD : ON_THE_PAGE;
    const names = await pressable(backend.idle, where);
    const isRefused = (document.body.textContent ?? "").includes("You do not have access");
    if (isRefused === mayLook) {
      problems.push(`${name}: ${mayLook ? "is refused" : "opens"} for ${role}`);
    }
    // Who leads trips shows nobody yet: this trip has no tour manager.
    const isOfTrip = !withoutTrip.has(name);
    if (mayLook && isOfTrip && seesTheTrip(role) && !hasTheTrip()) {
      problems.push(`${name}: the trip this person owns is not on it`);
    }
    for (const { message, name: asked } of backend.failures) {
      problems.push(`${name}: ${asked} was refused: ${message}`);
    }
    buttons.push(name, ...names.map((each) => `  ${each}`));
    close();
  }
  return { buttons, problems };
}

/** Opens every page the menu offers this person and says what went wrong on each. */
async function openEveryPage(role: StaffRole) {
  const office = convexTest({ modules, schema });
  rateLimiterTest.register(office);
  const trip = await office.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: accountOf(role),
      createdAt: 1,
      email: "person@citius.test",
      emailNormalized: "person@citius.test",
      name: role,
      roles: [role],
      updatedAt: 1,
    });
    return await fileTrip(ctx, staffId, accountOf(role));
  });
  const person = office.withIdentity({ subject: role, tokenIdentifier: accountOf(role) });
  const access = await person.query(api.crm.staff.getMyPortalAccess, {});
  const permissions = new Set<string>(access.permissions);
  const views = Object.entries(PORTAL_ROUTES).filter(([view]) =>
    canAccessPortalRoute({ access, has: (one) => permissions.has(one), view })
  );
  const problems: string[] = [];
  const buttons: string[] = [];
  for (const [view, { title }] of views) {
    const backend = connectFlowBackend(person);
    // biome-ignore lint/performance/noAwaitInLoops: one person opens them one after another
    const page = await openPage({ access, address: `/portal/${view}`, backend, view });
    if (!(await appears(hasHeading(title)))) {
      problems.push(`${view}: the heading ${title} never came`);
    }
    if (LISTS_THE_TRIP.has(view) && seesTheTrip(role) && !(await appears(hasTheTrip))) {
      problems.push(`${view}: the trip this person owns is not on it`);
    }
    for (const { message, name } of backend.failures) {
      problems.push(`${view}: ${name} was refused: ${message}`);
    }
    buttons.push(view, ...(await pressable(backend.idle, ON_THE_PAGE)).map((name) => `  ${name}`));
    page.close();
    const kind = OPENS.get(view);
    if (kind && seesTheTrip(role)) {
      const record = { access, backend: connectFlowBackend(person), id: trip[kind], kind, view };
      const names = await pressableOnRecord(record);
      if (names.length === 0) {
        problems.push(`${view}: the ${kind} of the trip does not open`);
      }
      buttons.push(`${view}, the ${kind} opened`, ...names.map((name) => `  ${name}`));
    }
  }
  const area = await openOperations(role, person, trip, permissions);
  buttons.push(...area.buttons);
  problems.push(...area.problems);
  return { buttons: `${buttons.join("\n")}\n`, opened: views.length, problems };
}

for (const role of ALL_ROLES) {
  defineFlow(`Every page in the menu of ${role} opens and is answered`, () =>
    onTheMadeUpDate(async () => {
      const { buttons, opened, problems } = await openEveryPage(role);
      expect(problems.join("\n")).toBe("");
      expect(opened).toBeGreaterThan(0);
      // A button that is new, gone or shown to other people than before.
      const difference = compareWithRecord("buttons", new Map([[role, buttons]]), RECORD);
      if (difference) {
        throw new Error(difference);
      }
    })
  );
}
