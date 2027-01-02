import type { Company } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { compareWithRecord } from "@convex/everyFunction/record.fixture";
import type { AppPage } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type ChoiceForm, sentByChoice } from "./formChoices";
import { usualCompany } from "./keptCompany";
import { type OperationsCompany, openOperationsCompany } from "./operationsCompany";
import { tripPage } from "./operationsPage";

/**
 * What a form sends, for every choice in it. Each option is taken once, the fields it brings are
 * filled in, the form is sent, and the usual option is taken back. A reason that is not the one
 * chosen, a second name that replaces the first, or notes that stay when their question is answered
 * with No are each another line in the record.
 */
const SAVE_PASSPORT = /^Save(?: and add)?$/;
const CREATE_LINK = /^Create (?:and send )?link$/;
const TRIP = { "Job Card": "JC/SA/001" };
const queries = () => import("@/app/portal/queries/page");
const leads = () => import("@/app/portal/inbound-leads/page");

const formsOf = ({ ids, orders }: Company) =>
  ({
    "Add a travel series": {
      address: `job-cards/${ids.jobCardId}`,
      page: () => import("@/app/portal/job-cards/[jobCardId]/page"),
      params: { jobCardId: String(ids.jobCardId) },
      press: ["More actions for JC/SA/001/26-27", "Add Travel Batch"],
      save: "Save",
    },
    "Add Expense": {
      address: "expenses",
      page: () => import("@/app/portal/expenses/page"),
      press: ["Add Expense"],
      save: "Save",
    },
    "Add PNR": {
      address: "flights",
      choose: TRIP,
      page: () => import("@/app/portal/flights/page"),
      press: ["Add PNR"],
      save: "Save",
    },
    "Add Staff": {
      address: "settings",
      page: () => import("@/app/portal/settings/page"),
      press: ["Add Staff"],
      save: "Save",
    },
    "Add seat": {
      address: "seat-allocation",
      choose: TRIP,
      page: () => import("@/app/portal/seat-allocation/page"),
      press: ["Add seat"],
      save: "Save",
    },
    "Assign teams": {
      address: `queries?open=assignQueryTeams&id=${orders.asked.queryId}`,
      // Two new names: with the old one taken back there is still something to save.
      choose: { "Contracting SPOC": "Contracting Head", "Ticketing SPOC": "Head of Ticketing" },
      leave: "Query",
      page: queries,
      save: "Save",
    },
    "Dismiss a lead": {
      address: `inbound-leads?open=inboundIntent&id=${ids.intentId}`,
      page: leads,
      save: "Dismiss lead",
    },
    "Issue Ticket": {
      address: "tickets",
      choose: TRIP,
      page: () => import("@/app/portal/tickets/page"),
      press: ["Issue Ticket"],
      save: "Save",
    },
    "Make a lead a query": {
      address: `inbound-leads?open=inboundIntent&id=${ids.intentId}`,
      page: leads,
      save: "Convert to Query",
    },
    "Managers' feedback": {
      address: `post-tour-feedback?open=tourFeedback&id=${ids.jobCardId}&view=managers`,
      page: () => import("@/app/portal/post-tour-feedback/page"),
      save: "Save feedback",
      who: "Tour Manager",
    },
    "New Proposal": {
      address: "proposals",
      page: () => import("@/app/portal/proposals/page"),
      press: ["New Proposal"],
      save: "Save",
      tick: ["Q-0001", "Q-0003"],
    },
    "New payment link": {
      address: `finance?open=invoice&id=${ids.invoiceId}`,
      page: () => import("@/app/portal/finance/page"),
      press: ["New link"],
      save: CREATE_LINK,
    },
    "New Query": { address: "queries", page: queries, press: ["New Query"], save: "Save query" },
    "Plan travel": {
      address: "travel-schedule?open=trip&id=new",
      page: () => import("@/app/portal/travel-schedule/page"),
      save: "Save travel",
    },
    "Record Leave": {
      address: "employees-on-leave",
      page: () => import("@/app/portal/employees-on-leave/page"),
      press: ["Record Leave"],
      save: "Save",
    },
    "Sales Decision": {
      address: `queries?open=salesDecision&id=${orders.offered.queryId}`,
      page: queries,
      save: "Save",
    },
  }) satisfies Record<string, ChoiceForm>;

const inOperations = ({ address, ...page }: AppPage) => ({
  ...page,
  address: address.replace("/portal/", ""),
});
/** A passport that is not issued yet, or has run out, is refused before it is sent. */
const PASSPORT_DAYS: ChoiceForm["typed"] = {
  "Date of birth": ["06/04/1988", "07/04/1988"],
  "Expiry date": ["21/11/2031", "22/11/2031"],
  "Issue date": ["22/11/2021", "23/11/2021"],
};
/** The forms in the panels of Operations, for the trip that everybody there has worked on. */
const operationsFormsOf = (company: OperationsCompany) => {
  const { files, ids } = company;
  const beside = (kind: string, id: string | undefined, who = "Operations") =>
    inOperations(tripPage(company, who, kind, id));
  return {
    "Operations, a child": { ...beside("person", ids.childId), save: "Save" },
    "Operations, a hotel": {
      ...beside("hotel", ids.hotelId),
      // Two changes: with one of them taken back there is still something to save.
      choose: { "Early check in": "Yes", "Late check out": "Yes" },
      save: "Save",
    },
    "Operations, a new group": { ...beside("group", "new"), save: "Save" },
    "Operations, a new hotel": { ...beside("hotel", "new"), save: "Save" },
    "Operations, a new person": { ...beside("add", ""), save: "Add" },
    "Operations, a passport in doubt": {
      ...beside("doubt", files.stranger),
      save: SAVE_PASSPORT,
      typed: PASSPORT_DAYS,
    },
    "Operations, a passport to compare": {
      ...beside("compare", ids.companionId),
      choose: { Sex: "M (male)" },
      save: "It matches",
      typed: PASSPORT_DAYS,
    },
    "Operations, an adult": { ...beside("person", ids.travellerId), save: "Save" },
    "Operations, the children": {
      ...beside("children", ""),
      // As for the hotel: another guardian, and the consent that came.
      choose: { "Parent or guardian of Tara Rao": "Nila Rao" },
      save: "Save",
      tick: ["The parent's consent"],
    },
  } satisfies Record<string, ChoiceForm>;
};
type OperationsForm = keyof ReturnType<typeof operationsFormsOf>;
const OPERATIONS_NAMES = [
  "Operations, a child",
  "Operations, a hotel",
  "Operations, a new group",
  "Operations, a new hotel",
  "Operations, a new person",
  "Operations, a passport in doubt",
  "Operations, a passport to compare",
  "Operations, an adult",
  "Operations, the children",
] as const satisfies readonly OperationsForm[];

type FormName = keyof ReturnType<typeof formsOf>;
const NAMES = [
  "Add Expense",
  "Add PNR",
  "Add seat",
  "Add Staff",
  "Add a travel series",
  "Assign teams",
  "Dismiss a lead",
  "Issue Ticket",
  "Make a lead a query",
  "Managers' feedback",
  "New payment link",
  "New Proposal",
  "New Query",
  "Plan travel",
  "Record Leave",
  "Sales Decision",
] as const satisfies readonly FormName[];

function everyChoiceIn(name: string, sent: () => Promise<string[]>) {
  defineFlow(`Every choice in the form ${name} sends the same as before`, () =>
    onTheMadeUpDate(async () => {
      const lines = await sent();
      const record = new Map([[name, `${name}\n  ${lines.join("\n  ")}\n`]]);
      const difference = compareWithRecord("choices", record, {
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

for (const name of NAMES) {
  everyChoiceIn(name, async () => {
    const company = await usualCompany();
    return await sentByChoice(company, formsOf(company)[name]);
  });
}
for (const name of OPERATIONS_NAMES) {
  everyChoiceIn(name, async () => {
    const company = await openOperationsCompany();
    return await sentByChoice(company, operationsFormsOf(company)[name]);
  });
}
