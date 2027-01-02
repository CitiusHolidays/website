import type { ModalCommandId } from "@/lib/portal/modalCommandAdapter";

/**
 * Whose form it is. A panel covers the record it was opened over, so each form says which one it is
 * about, in a field or in a line of its own. `everyFormForRole.flow.tsx` opens them and looks. A form
 * that is missing here is red there, and so is one that stops naming its record.
 */
interface Named {
  /** The form of the shared panel it opens. The others have a file of their own. */
  modal?: ModalCommandId;
  /** What names the record, as staff know it. A role can be led to another one of the same kind. */
  names: RegExp;
}
interface Unnamed {
  modal?: ModalCommandId;
  /** Why it names no record. */
  names: string;
}

const NEW = "It makes a new record";
const MANY = "It is about a whole list";
/** A query where its form names it: the code, then the client. */
const QUERY = /Q-\d{4} (?:·|-) [A-Z]\w+ \w+/;
const CLAIM = /Reject expense\n?[A-Z][\w&]* expense · .*INR [\d,]+/;
/** Somebody who may only look at the files is not told whose they are, as on the live site. */
const FILES =
  /(?:Job Card JC\/|Proposal P-|Query Q-)\d?|You have read-only access to the linked sources/;
const TRIP = /Journey Textiles/;

const NAMES = {
  "a claim Finance sends back": { modal: "expenseReject", names: CLAIM },
  "a claim the manager sends back": { modal: "expenseReject", names: CLAIM },
  "a contact for travellers": { names: NEW },
  "a correction of office times": { names: /Sales/ },
  "a correction of office times, deleted": { names: /Sales/ },
  "a Job Card": { modal: "jobCard", names: TRIP },
  "a Job Card shared": { modal: "addJobCardCollaborator", names: TRIP },
  "a Job Card, its contracting contact": { modal: "assignContractingOwner", names: TRIP },
  "a Job Card, its files": { names: FILES },
  "a Job Card, its Operations contact": { modal: "assignOperationsOwner", names: TRIP },
  "a Job Card, its ticketing contact": { modal: "assignTicketingOwner", names: TRIP },
  "a lead": { names: /Website Visitor/ },
  "a message to travellers": { names: NEW },
  "a new expense": { modal: "expense", names: NEW },
  "a new invite": { names: NEW },
  "a new leave": { modal: "leave_create", names: NEW },
  "a new PNR": { modal: "pnr", names: NEW },
  "a new payment link": { names: /INV-1/ },
  "a new proposal": { modal: "proposal", names: NEW },
  "a new query": { modal: "query", names: NEW },
  "a new seat": { modal: "seat", names: NEW },
  "a new ticket": { modal: "ticket", names: NEW },
  "a new travel series": { modal: "travelBatch", names: TRIP },
  "a PNR": { modal: "pnr", names: /JRNY01/ },
  "a payment to look at": { names: /Kailash/ },
  "a proposal": { modal: "proposal", names: /Offered Optics/ },
  "a proposal, a colleague invited": {
    modal: "addProposalCollaborator",
    names: /Offered Optics/,
  },
  "a proposal, its files": { names: FILES },
  "a query": { modal: "query", names: /Asked Mills|Cement Works/ },
  "a query, its files": { names: FILES },
  "a query, its itinerary": { names: /Attachments: Q-\d/ },
  "a query, its progress": { modal: "queryStatus", names: QUERY },
  "a query, its teams": { modal: "assignQueryTeams", names: QUERY },
  "a query, the Sales Decision": { modal: "salesDecision", names: QUERY },
  "a request sent back": { modal: "approvalDecide", names: /APR-/ },
  "a request with a question": { modal: "approvalDecide", names: /APR-/ },
  "a seat": { modal: "seat", names: /12A/ },
  "a ticket": { modal: "ticket", names: /T-1/ },
  "an expense": { modal: "expense", names: TRIP },
  "an invoice": { modal: "invoice", names: /INV-1/ },
  "an office": { names: /Pune/ },
  "flights brought in": { names: MANY },
  "flights taken out": { names: MANY },
  "Operations, a child": { names: /Tara Rao/ },
  "Operations, a hotel": { names: /Own/ },
  "Operations, a manager from outside": { names: /Own/ },
  "Operations, a new group": { names: TRIP },
  "Operations, a new hotel": { names: TRIP },
  "Operations, a new manager from outside": { names: NEW },
  "Operations, a new passport": { names: /Ravi/ },
  "Operations, a new person": { names: TRIP },
  "Operations, a passport in doubt": { names: /IYER/ },
  "Operations, a passport to compare": { names: /Ravi/ },
  "Operations, a sheet brought in": { names: MANY },
  "Operations, an adult": { names: /Asha/ },
  "Operations, the children": { names: TRIP },
  "Operations, the dates of a passport": { names: /Ravi/ },
  "Operations, the group": { names: TRIP },
  "Operations, the rooms": { names: TRIP },
  "Operations, the sheets": { names: TRIP },
  "Operations, the tour manager": { names: TRIP },
  "Operations, the visas": { names: TRIP },
  "passengers brought in": { names: MANY },
  "passengers taken out": { names: MANY },
  "somebody new on the staff": { modal: "staff", names: NEW },
  "somebody on the staff": { modal: "staff", names: /@citius.test/ },
  "somebody's leave": { modal: "leave_create", names: /Sales/ },
  "somebody's travel": { names: /Baku/ },
  "trip access given back": { names: /Name not recorded/ },
  "trip access taken away": { names: /Organizer/ },
} satisfies Record<string, Named | Unnamed>;

/** By the name of the form in the walk. */
export const FORM_NAMES = new Map<string, Named | Unnamed>(Object.entries(NAMES));
