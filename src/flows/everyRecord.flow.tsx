import type { Company } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { compareWithRecord } from "@convex/everyFunction/record.fixture";
import type { ComponentType } from "react";
import type { RecordKind } from "@/lib/portal/recordLink";
import { type AppPage, appears, openAppPage, press } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { usualCompany } from "./keptCompany";
import { fillOpenFields } from "./openFields";
import { factsIn, words } from "./shownFacts";
import { onceStill } from "./stillness";

/**
 * What an opened record says, fact by fact: a balance that shows another amount or a SPOC that is
 * somebody else is another line here. Each kind of record in `RECORD_KINDS` has to have its place.
 */
interface Place {
  ids: readonly (string | undefined)[];
  /** Loads the page this kind opens over, as Next.js would. */
  page: () => Promise<{ default: ComponentType }>;
  path: string;
}

const placesOf = ({ ids, orders }: Company) =>
  ({
    approval: {
      ids: [ids.approvalId],
      page: () => import("@/app/portal/approvals/page"),
      path: "approvals",
    },
    expense: {
      ids: [ids.splitExpenseId, ids.sentExpenseId],
      page: () => import("@/app/portal/expenses/page"),
      path: "expenses",
    },
    inboundIntent: {
      ids: [ids.intentId],
      page: () => import("@/app/portal/inbound-leads/page"),
      path: "inbound-leads",
    },
    invoice: {
      ids: [ids.invoiceId, ids.plainInvoiceId],
      page: () => import("@/app/portal/finance/page"),
      path: "finance",
    },
    leave: {
      ids: [ids.leaveId],
      page: () => import("@/app/portal/employees-on-leave/page"),
      path: "employees-on-leave",
    },
    pnr: { ids: [ids.pnrId], page: () => import("@/app/portal/ticketing/page"), path: "ticketing" },
    proposal: {
      ids: [orders.ordered.proposalId, orders.priced.proposalId],
      page: () => import("@/app/portal/proposals/page"),
      path: "proposals",
    },
    query: {
      ids: [orders.ordered.queryId, orders.asked.queryId],
      page: () => import("@/app/portal/queries/page"),
      path: "queries",
    },
    seat: {
      ids: [ids.seatAllocationId],
      page: () => import("@/app/portal/seat-allocation/page"),
      path: "seat-allocation",
    },
    ticket: {
      ids: [ids.ticketId],
      page: () => import("@/app/portal/tickets/page"),
      path: "tickets",
    },
    tourFeedback: {
      ids: ["report", "travellers", "managers"].map((view) => `${ids.jobCardId}&view=${view}`),
      page: () => import("@/app/portal/post-tour-feedback/page"),
      path: "post-tour-feedback",
    },
    trip: {
      ids: [ids.travelId],
      page: () => import("@/app/portal/travel-schedule/page"),
      path: "travel-schedule",
    },
  }) satisfies Record<RecordKind, Place>;

/** The side panels share its looks, so it goes by its own mark. */
const PAYMENT_ROW = "main [data-record-opener]";
const DRAWER = '[data-testid="portal-record-drawer"]';
const PANEL = '[role="dialog"]';
const REST = "h1, h2, h3, li, p";

/** Its facts, and what else it says in words. */
function shownIn(place: string) {
  const open = document.querySelector(place);
  const rest = [...(open?.querySelectorAll(REST) ?? [])].filter(
    (part) => !(part.querySelector(REST) || part.closest("dl, table"))
  );
  return open
    ? [...factsIn(open), ...rest.map(words).flatMap((line) => (line ? [`  ${line}`] : []))]
    : [];
}

/** Records that have a page of their own, and the pages that no route of the list engine opens. */
const pagesOf = ({ ids }: Company) => ({
  jobCard: {
    address: `/portal/job-cards/${ids.jobCardId}`,
    page: () => import("@/app/portal/job-cards/[jobCardId]/page"),
    params: { jobCardId: String(ids.jobCardId) },
  },
  myDay: {
    address: "/portal/office-check-in",
    page: () => import("@/app/portal/office-check-in/page"),
  },
  paymentReview: {
    address: "/portal/payment-review",
    page: () => import("@/app/portal/payment-review/page"),
  },
  recovery: {
    address: "/portal/recovery",
    page: () => import("@/app/portal/recovery/page"),
  },
});

async function everyRecord(company: Company, who: string) {
  const records = new Map<string, string>();
  const read = async (address: Omit<AppPage, "who">, place: string, row = "") => {
    const opened = await openAppPage(company, { ...address, who });
    let shown =
      (await onceStill(opened.backend.idle, () => shownIn(place))) ||
      "  nothing opens for this role";
    const opener = row ? document.querySelector<HTMLElement>(row) : null;
    if (opener) {
      // It opens a panel of its own, which has no address.
      press(opener);
      await appears("The panel of the first row", () => document.querySelector(PANEL));
      shown += `\n  the first row, opened\n${await onceStill(opened.backend.idle, () => shownIn(PANEL))}`;
    }
    opened.close();
    return shown;
  };
  for (const [kind, { ids, page, path }] of Object.entries(placesOf(company))) {
    let shown = "";
    for (const [index, id] of ids.entries()) {
      const address = `/portal/${path}?open=${kind}&id=${id}`;
      // biome-ignore lint/performance/noAwaitInLoops: one record after another
      shown += `${kind} ${index + 1} for ${who}\n${await read({ address, page }, DRAWER)}\n`;
    }
    records.set(kind, shown);
  }
  for (const [name, address] of Object.entries(pagesOf(company))) {
    const row = name === "paymentReview" ? PAYMENT_ROW : "";
    // biome-ignore lint/performance/noAwaitInLoops: one page after another
    records.set(name, `${name} for ${who}\n${await read(address, "main", row)}\n`);
  }
  return records;
}

// Operations have fewer rights: they are refused orders, invoices and leads, and see less of a trip.
for (const who of ["Admin", "Operations"]) {
  defineFlow(`Every opened record says the same to ${who} as before`, () =>
    onTheMadeUpDate(async () => {
      const company = await usualCompany();
      const ids = Object.values(placesOf(company)).flatMap((place) => place.ids);
      await fillOpenFields(
        company,
        [company.ids.jobCardId, ...ids].flatMap((id) => id ?? [])
      );
      const difference = compareWithRecord(`opened/${who}`, await everyRecord(company, who), {
        accept: "bun run test:screen-records",
        at: new URL("./records/", import.meta.url),
        path: "src/flows/records",
        who: "The Staff Workspace",
      });
      if (difference) {
        throw new Error(difference);
      }
    })
  );
}
