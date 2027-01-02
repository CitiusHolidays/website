/** Small pieces of code the guards are tried on. Every past fault names where it happened. */
export interface Sample {
  /** Other files the piece needs. */
  beside?: Record<string, string>;
  code: string;
  /** The guard that must speak. Left out where silence is right. */
  guard?: string;
  /** What the message must say, so that the reader knows the fix. */
  names?: string;
  /** What it must not say, because somebody would do just that. */
  neverSays?: string;
  path?: string;
}

/** The dollar sign of a template inside a piece of code. */
const D = "$";
/** A project's colors, for the guard that knows them. */
const THEME = {
  "src/app/globals.css":
    '@import "tailwindcss";\n@theme { --color-brand-dark: #1a2c4e; --color-brand-light: #f8fafc; --color-public-night: #0b1026; }\n',
};
const INVITES = "export const endInviteOnEmailChange = async () => {};";

export const PAST_FAULTS = {
  "a booking confirmed past its payment rules": {
    code: `export const confirm = async (ctx, id) => { await ctx.db.patch("bookings", id, { status: "confirmed" }); };`,
    guard: "booking-money",
    names: "bookings.ts",
  },
  "a button marked off for screen readers only": {
    code: `export const Next = ({ atEnd, go }) => <button aria-disabled={atEnd || undefined} onClick={() => go(1)} type="button">Next</button>;`,
    guard: "dead-look",
    path: "src/components/portal/Next.tsx",
  },
  "a button that jumps when pressed": {
    code: `export const Next = ({ go }) => <button className="transition-[background-color,transform] duration-200 active:scale-95" onClick={go} type="button">Next</button>;`,
    guard: "jumpy-press",
    names: "transition-[background-color,scale]",
    path: "src/components/ui/Gallery.tsx",
  },
  "a button that looks off and still saves": {
    code: `export const Save = ({ busy }) => { const save = async () => { await saveTrip({}); }; return <button className={busy ? "btn cursor-not-allowed" : "btn"} onClick={save} type="button">Save</button>; };`,
    guard: "dead-look",
    names: "Set `disabled`",
    path: "src/components/portal/Save.tsx",
  },
  "a button that shrinks while it is switched off": {
    code: `export const Send = ({ busy }) => <button className="transition-transform active:scale-[0.99]" disabled={busy} type="submit">Send</button>;`,
    guard: "press-when-off",
    names: "not-disabled:active:scale-[0.99]",
    path: "src/components/auth/Send.tsx",
  },
  "a color with two letters swapped": {
    beside: THEME,
    code: `export const Slip = () => <p className="text-brand-drak">Slip</p>;`,
    guard: "unknown-color",
    names: "If you meant text-brand-dark, write that.",
    path: "src/components/portal/Slip.tsx",
  },
  "a customer sign-in looked up without its linked ids, staffPasswordSetup R370-R2-1": {
    code: `const owns = (ctx, authUserId) => ctx.db.query("bookings").withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId)).first();
export const check = async (ctx, staff) => await owns(ctx, staff.authUserId);`,
    guard: "linked-identities",
    names: "linkedIdentities(ctx, id)",
  },
  "a dark surface whose name is one letter away from a nearly white one": {
    beside: THEME,
    code: `export const Night = () => <p className="bg-brand-night text-white">Night</p>;`,
    guard: "unknown-color",
    names: "brand-dark, brand-light, public-night. Then check that the text can be read",
    neverSays: "bg-brand-light",
    path: "src/components/portal/Night.tsx",
  },
  "a date rolled over, 357 F4": {
    code: `export const expiry = (day: string) => new Date(\`${D}{day}T00:00:00Z\`).getTime();`,
    guard: "raw-date-parse",
    names: "calendarDayMs",
  },
  "a file name with no limit, app-points R2 F1": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
export const start = mutation({ args: { fileName: v.string(), size: v.number() }, handler: async (ctx, args) => { await ctx.db.insert("attachments", { fileName: args.fileName }); } });`,
    guard: "bounded-text",
    names: "boundedFileName",
  },
  "a file type with no limit, app-points R2 F1": {
    code: `import { action } from "../_generated/server"; import { v } from "convex/values";
export const send = action({ args: { mimeType: v.optional(v.string()) }, handler: async (ctx, { mimeType }) => await ctx.runMutation(save, { mimeType }) });`,
    guard: "bounded-text",
  },
  "a foreign expense shown as INR, AUDIT 5": {
    code: `import { formatMoney } from "@convex/lib/money";
export const Cell = ({ row }) => <td>{formatMoney(row.amount)}</td>;`,
    guard: "row-currency",
    names: "row.currency",
    path: "src/components/portal/ExpenseCell.tsx",
  },
  "a leave list in a color the theme does not have": {
    beside: THEME,
    code: `export const Days = ({ days }) => <p className="text-brand-text text-sm">{days}</p>;`,
    guard: "unknown-color",
    names: "text-brand-text",
    path: "src/components/portal/LeaveDays.tsx",
  },
  "a local clock hid the clock-out button, 361 F1": {
    code: `export const today = (now: Date) => \`${D}{now.getFullYear()}-${D}{now.getMonth() + 1}-${D}{now.getDate()}\`;`,
    guard: "local-clock",
    names: "indiaCalendarDate",
    path: "src/lib/portal/localToday.ts",
  },
  "a metric grouped by UTC day, REPORT-crm F10": {
    code: "export const utcDay = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);",
    guard: "utc-day",
    names: "indiaCalendarDate",
  },
  "a passenger sheet changed a phone and left the invite open, msg F1": {
    code: `import { patchWithE2eOwnership } from "./lib/e2eOwnership";
function fromRow(row) { const patch = { updatedAt: 1 }; addGiven(patch, { contactNo: row.contactNo }); return patch; }
function addGiven(patch, fields) { for (const [field, value] of Object.entries(fields)) { if (value) { patch[field] = value; } } }
export const save = async (ctx, id, row) => { const patch = fromRow(row); await patchWithE2eOwnership(ctx, "travellers", id, patch); };`,
    guard: "traveller-contact",
    names: "convex/crm/travellers.ts",
  },
  "a passport's dates saved past the visa desk's note": {
    code: `export const correct = async (ctx, details, sealed, day) => { await ctx.db.patch("passportDetails", details._id, { encryptedPayload: sealed, expiryDate: day }); };`,
    guard: "passport-details",
    names: "savePassportDetails",
  },
  "a passport's end moved on the traveller alone": {
    code: `export const end = async (ctx, id, day) => { await patchWithE2eOwnership(ctx, "travellers", id, { passportExpiryDate: day }); };`,
    guard: "passport-details",
    names: "passportDetailsWrite.ts",
  },
  "a payment failure nobody saw": {
    code: "export async function pay(link) { try { await recordPayment(link); await submitPayment(link); } catch { return null; } }",
    guard: "silent-failure",
    names: "toast.error",
    path: "src/lib/paymentLinks/pay.ts",
  },
  "a pipeline move that failed without a word, AUDIT 2": {
    code: `export const Card = ({ moveCard, id }) => <button onClick={() => { updateStage({ id }).catch(() => undefined); }} type="button">Move</button>;`,
    guard: "silent-failure",
    path: "src/components/portal/Card.tsx",
  },
  "a retention job that worked out the trip's end itself, d30af01dc": {
    code: "export const isOver = (batch, job, cutoff) => (batch.travelEndDate || job.travelEndDate) < cutoff;",
    guard: "trip-end",
    names: "travellerTripEndDate",
    path: "convex/crm/passportNameScanRetention.ts",
  },
  "a run called stuck by the clock in a query, passportNameScans": {
    code: `import { query } from "../_generated/server";
export const run = query({ args: {}, handler: async (ctx) => { const row = await ctx.db.query("runs").first(); return { stalled: row.heartbeatAt < new Date().getTime() }; } });`,
    guard: "query-clock",
  },
  "a sheet raised Total Seats past the PNR's rules, 364 F1": {
    code: `export const grow = async (ctx, pnr, issued) => { await ctx.db.patch("pnrs", pnr._id, { totalSeats: Math.max(pnr.totalSeats, issued) }); };`,
    guard: "pnr-total-seats",
    names: "handleUpdatePnr",
  },
  "a switch's end judged by the clock in a query, customerPayments": {
    code: `import { query } from "../_generated/server";
async function isOn(ctx) { return (await controlOf(ctx, { at: Date.now() })).enabled; }
export const page = query({ args: {}, handler: async (ctx) => await isOn(ctx) });`,
    guard: "query-clock",
    names: "assertReferenceNow",
  },
  "a time limit Convex's runtime lacks, msg note on sentApi": {
    code: `import { action } from "../_generated/server";
export const ping = action({ args: {}, handler: async () => { await fetch("https://api.sent.dm", { signal: AbortSignal.timeout(1000) }); } });`,
    guard: "convex-runtime",
    names: "use node",
  },
  "an approval email in fixed rupees, AUDIT 5": {
    code: `export const line = (expense) => \`Expense of ₹${D}{expense.amount.toLocaleString()} needs approval\`;`,
    guard: "row-currency",
  },
  "an expense marked as paid back past Finance's rules": {
    code: `export const pay = async (ctx, id) => { await ctx.db.patch("expenseEntries", id, { reimbursementStatus: "Reimbursed" }); };`,
    guard: "expense-decision",
    names: "`handleSetExpensePaidBack` for an expense",
    path: "convex/crm/expenseCommands.ts",
  },
  "bytes kept with Buffer in the default runtime": {
    code: `import { mutation } from "../_generated/server";
export const keep = mutation({ args: {}, handler: async () => Buffer.from("a").toString("base64") });`,
    guard: "convex-runtime",
  },
  "dates cleared on a Job Card, 02a1dd160": {
    code: `export const postpone = async (ctx, id) => { await ctx.db.patch("jobCards", id, { travelStartDate: "", travelEndDate: "" }); };`,
    guard: "job-card-dates",
    names: "jobCardCommands.ts",
  },
  "dates typed onto a batch from another form, d30af01dc": {
    code: `export const move = async (ctx, id, date) => { await ctx.db.patch("travelBatches", id, { travelEndDate: date }); };`,
    guard: "batch-dates",
  },
  "photos that never stood two in a row": {
    code: `export const Photos = ({ rows }) => <section><ul className="@container grid @md:grid-cols-2 gap-3">{rows}</ul></section>;`,
    guard: "own-container",
    names: "@md:grid-cols-2",
    path: "src/components/portal/Photos.tsx",
  },
  "points kept under one sign-in id, game F6": {
    code: `export const visits = async (ctx, identity) => await ctx.db.query("sacredBharatVisits").withIndex("by_authUserId", (q) => q.eq("authUserId", identity.subject)).collect();`,
    guard: "linked-identities",
    names: "authorizedCustomerIdentityIds",
  },
  "somebody's phone number deleted elsewhere": {
    code: `export const drop = async (ctx, id) => { await ctx.db.delete("customerPhoneContacts", id); };`,
    guard: "record-deletes",
    names: "`forgetTravellerPhones` for a traveller who goes",
  },
  "status changed on a decided order, REPORT-wave F11": {
    code: `export const setStatus = async (ctx, id, status) => { await ctx.db.patch("queries", id, { contractingStatus: status }); };`,
    guard: "order-status",
    names: "queryCommands.ts",
  },
  "the visa desk's note set from another file": {
    code: `export const tick = async (ctx, id, staffId) => { await ctx.db.insert("passportVisaDeskChecks", { at: 1, by: staffId, revision: 1, travellerId: id }); };`,
    guard: "passport-details",
  },
} satisfies Record<string, Sample>;

export const WORKAROUNDS = {
  "a checked day that is then changed": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (day: string) => { if (!isCalendarDate(day)) { return null; } day = day.replace("02-28", "02-31"); return Date.parse(\`${D}{day}T00:00:00+05:30\`); };`,
    guard: "raw-date-parse",
  },
  "a date moved on the reader's clock": {
    code: "export const next = (at: number) => { const date = new Date(at); date.setDate(date.getDate() + 1); return date; }; export const late = (day: Date) => { day.setHours(23); };",
    guard: "local-clock",
    path: "src/lib/portal/movedDate.ts",
  },
  "a day checked and then read from another text": {
    code: `import { isCalendarDate } from "./referenceTimePolicy"; export const start = (day: string, other: string) => isCalendarDate(day) ? Date.parse(\`${D}{other}T00:00:00+05:30\`) : null;`,
    guard: "raw-date-parse",
  },
  "a day only one of two checks holds for": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (day: string, sure: boolean) => sure || isCalendarDate(day) ? Date.parse(\`${D}{day}T00:00:00+05:30\`) : null;`,
    guard: "raw-date-parse",
  },
  "a day read where the check said no": {
    code: `import { isCalendarDate } from "./referenceTimePolicy"; export const start = (day: string) => isCalendarDate(day) ? null : Date.parse(\`${D}{day}T00:00:00+05:30\`);`,
    guard: "raw-date-parse",
  },
  "a failure turned into an unused false": {
    code: "export const go = (id) => { cancelBooking(id).catch(() => false); };",
    guard: "silent-failure",
    path: "src/lib/portal/unusedFalse.ts",
  },
  "a formatter under another name": {
    code: `import { formatMoney as money } from "../lib/money"; export const words = (row) => { const { amount } = row; return money(amount, "INR"); };`,
    guard: "row-currency",
  },
  "a helper of this file handed whatever the caller got": {
    code: `async function step(ctx, id, patch: Partial<Doc<"travellers">>) { const written = { ...patch, updatedAt: 1 }; await ctx.db.patch("travellers", id, written); }
export const save = async (ctx, id, given) => { await step(ctx, id, given); };`,
    guard: "traveller-contact",
    names: "hides its fields",
  },
  "a helper other files can call too": {
    code: `export async function step(ctx, id, patch: Partial<Doc<"travellers">>) { const written = { ...patch, updatedAt: 1 }; await ctx.db.patch("travellers", id, written); }
export const approve = async (ctx, id) => { await step(ctx, id, { visaStatus: "Approved" }); };`,
    guard: "traveller-contact",
    names: "hides its fields",
  },
  "a helper passed on by its name": {
    code: `async function step(ctx, id, patch: Partial<Doc<"travellers">>) { const written = { ...patch, updatedAt: 1 }; await ctx.db.patch("travellers", id, written); }
export const steps = { step }; export const approve = async (ctx, id) => { await step(ctx, id, { visaStatus: "Approved" }); };`,
    guard: "traveller-contact",
    names: "hides its fields",
  },
  "a helper that takes any fields": {
    code: `export const patchAny = async (ctx, id, patch: Partial<Doc<"invoices">>) => { await ctx.db.patch("invoices", id, patch); };`,
    guard: "invoice-money",
    names: "hides its fields",
  },
  "a kept STOP deleted elsewhere": {
    code: `export const drop = async (ctx, id) => { await ctx.db.delete("customerPhoneStops", id); };`,
    guard: "record-deletes",
    names: "`openContact` for a number that is used again",
  },
  "a kept STOP written elsewhere": {
    code: `export const keep = async (ctx, phoneHash, stoppedAt) => { await ctx.db.insert("customerPhoneStops", { phoneHash, stoppedAt }); };`,
    guard: "kept-stop",
    names: "customerPhoneStops.ts",
  },
  "a look switched off through a class helper": {
    code: `export const Save = ({ busy }) => <button className={cx("btn", busy && "cursor-not-allowed opacity-60")} onClick={() => saveTrip({})} type="button">Save</button>;`,
    guard: "dead-look",
    path: "src/components/portal/ClassHelper.tsx",
  },
  "a name held against a pattern that lets one part go on without end": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values"; export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { if (!/^[a-z ]{1,80}[a-z]*$/.test(args.name)) { throw new Error("Not a name"); } return await ctx.db.insert("offices", { name: args.name }); } });`,
    guard: "bounded-text",
  },
  "a name held against a pattern that reads one line of it": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values"; export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { if (!/^[a-z ]{1,80}$/m.test(args.name)) { throw new Error("Not a name"); } return await ctx.db.insert("offices", { name: args.name }); } });`,
    guard: "bounded-text",
  },
  "a name kept under another name": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const pick = mutation({ args: { templateName: v.string() }, handler: async (ctx, args) => { const wanted = args.templateName.trim(); await ctx.db.insert("offices", { name: wanted }); } });`,
    guard: "bounded-text",
  },
  "a name looked up and then kept": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = new Map([["a", 1]]); export const pick = mutation({ args: { templateName: v.string() }, handler: async (ctx, args) => { KNOWN.get(args.templateName); await ctx.db.insert("offices", { name: args.templateName }); } });`,
    guard: "bounded-text",
  },
  "a name looked up with the whole form kept": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = new Map([["a", 1]]); export const pick = mutation({ args: { templateName: v.string() }, handler: async (ctx, args) => { KNOWN.get(args.templateName); await ctx.db.insert("offices", { ...args }); } });`,
    guard: "bounded-text",
  },
  "a name taken out of the arguments and kept": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = new Set(["a"]); export const pick = mutation({ args: { templateName: v.string() }, handler: async (ctx, { templateName }) => { KNOWN.has(templateName); await ctx.db.insert("offices", { name: templateName }); } });`,
    guard: "bounded-text",
  },
  "a name without a limit in a save made by a helper of our own": {
    beside: {
      "convex/crm/seenSave.ts":
        'import { mutation as save } from "../_generated/server";\nexport function seenSave({\n  args,\n  handler,\n}: {\n  args: object;\n  handler: () => null;\n}) {\n  return save({ args, handler });\n}\n',
    },
    code: `import { v } from "convex/values"; import { seenSave } from "./seenSave";
export const make = seenSave({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: args.name }) });`,
    guard: "bounded-text",
  },
  "a noop handler": {
    code: "const noop = () => {}; export const go = (id) => { deleteTicket(id).catch(noop); };",
    guard: "silent-failure",
    path: "src/lib/portal/noop.ts",
  },
  "a patch built step by step": {
    code: `export const link = async (ctx, id, next) => { const patch: RuntimeObject = {}; patch["authUserId"] = next; await ctx.db.patch("staffUsers", id, patch); };`,
    guard: "staff-sign-in",
  },
  "a patch filled from a list of names": {
    code: `export const seat = async (ctx, id, seatNumber) => { const patch = {}; for (const [field, value] of Object.entries({ seatNumber })) { patch[field] = value; } await ctx.db.patch("tickets", id, patch); };`,
    guard: "ticket-seats",
  },
  "a payment nobody booked, written elsewhere": {
    code: `export const note = async (ctx, paymentId) => { await ctx.db.insert("unbookedPayments", { amountMinor: 500, paymentId }); };`,
    guard: "unbooked-payment",
    names: "unbookedPayments.ts",
  },
  "a person looked up by a filter": {
    code: `export const mine = (ctx, identity) => ctx.db.query("bookings").filter((q) => q.eq(q.field("userId"), identity.subject)).collect();`,
    guard: "linked-identities",
  },
  "a phone handed to a helper of this file": {
    code: `async function step(ctx, id, patch: Partial<Doc<"travellers">>) { const written = { ...patch, updatedAt: 1 }; await ctx.db.patch("travellers", id, written); }
export const approve = async (ctx, id) => { await step(ctx, id, { visaStatus: "Approved" }); };
export const call = async (ctx, id, contactNo) => { await step(ctx, id, { contactNo }); };`,
    guard: "traveller-contact",
    names: "second way to write",
  },
  "a phone in a wrapper that marks changes": {
    code: `import { withChangeMarks } from "./lib/changeMarks"; export const call = async (ctx, id, guest, contactNo) => { await ctx.db.patch("travellers", id, withChangeMarks(ctx, guest, { contactNo })); };`,
    guard: "traveller-contact",
  },
  "a record deleted by its id alone": {
    code: "export const drop = async (ctx, invoice) => { await ctx.db.delete(invoice._id); };",
    guard: "unnamed-table",
  },
  "a record replaced and its failure swallowed": {
    code: `export async function keep(ctx, id, row) { try { await ctx.db.replace("offices", id, row); } catch { return null; } }`,
    guard: "silent-failure",
  },
  "a refund written past the ledger": {
    code: `export const refund = async (ctx, id) => { await ctx.db.patch("paymentLinks", id, { refundedMinor: 500 }); };`,
    guard: "payment-link-money",
  },
  "a rupee sign joined on with a plus": {
    code: `export const words = (row) => "₹" + row.amount;`,
    guard: "row-currency",
    path: "src/lib/portal/joinedRupee.ts",
  },
  "a STOP written down elsewhere": {
    code: `export const stop = async (ctx, contactId, at) => { await ctx.db.patch("customerPhoneContacts", contactId, { stoppedAt: at }); };`,
    guard: "traveller-phones",
    names: "customerPhoneConsent.ts",
  },
  "a sign-in id renamed on the way": {
    code: `export const mine = async (ctx, identity) => { const me = identity.subject; return await ctx.db.query("bookings").withIndex("by_userId", (q) => q.eq("userId", me)).collect(); };`,
    guard: "linked-identities",
  },
  "a slow read that changes the answer": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const list = query({ args: {}, handler: async (ctx) => { const began = Date.now(); const rows = await ctx.db.query("offices").take(5); if (Date.now() - began > 500) { console.warn("slow"); return []; } return rows; } });`,
    guard: "query-clock",
  },
  "a table held in a constant": {
    code: `const TABLE = "invoices"; export const settle = async (ctx, id) => { await ctx.db.patch(TABLE, id, { receivedAmount: 5 }); };`,
    guard: "invoice-money",
  },
  "a table nobody can name": {
    code: "export const patchIn = async (ctx, table, id, value) => { await ctx.db.patch(table, id, value); };",
    guard: "unnamed-table",
  },
  "a UTC day through a constant and split": {
    code: `export const day = (at: number) => { const iso = new Date(at).toISOString(); return iso.split("T")[0]; };`,
    guard: "utc-day",
  },
  "a wrapper spreads the fields in": {
    code: `import { patchWithE2eOwnership as write } from "./lib/e2eOwnership"; const fields = (n) => ({ issuedSeats: n });
export const set = async (ctx, id, n) => { await patchWithE2eOwnership(ctx, "pnrs", id, { ...fields(n), updatedAt: 1 }); };`,
    guard: "pnr-issued-seats",
  },
  "a wrapper with a name that does not say it writes": {
    beside: {
      "convex/lib/keep.ts": "export const keep = async (_ctx, _table, _id, _value) => {};\n",
    },
    code: `import { keep } from "../lib/keep"; export const set = async (ctx, id) => { await keep(ctx, "pnrs", id, { issuedSeats: 3 }); };`,
    guard: "pnr-issued-seats",
  },
  "another trip's day than the one checked": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (a: { startDate: string }, b: { startDate: string }) => isCalendarDate(a.startDate) ? Date.parse(\`${D}{b.startDate}T00:00:00+05:30\`) : null;`,
    guard: "raw-date-parse",
  },
  "Date parse taken apart": {
    code: "const { parse } = Date; export const when = (text: string) => parse(text);",
    guard: "raw-date-parse",
  },
  "Date parse under another name": {
    code: "const read = Date.parse; export const when = (text: string) => read(text);",
    guard: "raw-date-parse",
  },
  "rupees beside a test of something else": {
    code: `import { formatMoney } from "@convex/lib/money"; export const words = (row) => (row.status === "INR" ? formatMoney(row.amount) : "");`,
    guard: "row-currency",
    path: "src/lib/portal/otherTest.ts",
  },
  "rupees where the row is not in rupees": {
    code: `export const words = (row) => (row.currency === "INR" ? "" : "₹" + row.amount);`,
    guard: "row-currency",
    path: "src/lib/portal/notRupees.ts",
  },
  "the clock logged and then used in a query": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const list = query({ args: {}, handler: async (ctx) => { const now = Date.now(); console.log(now); return (await ctx.db.query("offices").take(5)).filter((row) => row.at < now); } });`,
    guard: "query-clock",
  },
  "the clock two helpers down and a handler by name": {
    code: `import { query as live } from "../_generated/server"; const query = live;
const now = () => Date.now(); const age = (row) => now() - row.at;
async function read(ctx) { const rows = await ctx.db.query("rows").take(5); return rows.map((row) => age(row)); }
export const ages = query({ args: {}, handler: read });`,
    guard: "query-clock",
  },
  "the database taken out of ctx": {
    code: `export const pay = async (ctx, id) => { const { db: store } = ctx; await store.patch("paymentLinks", id, { status: "paid" }); };`,
    guard: "payment-link-money",
  },
  "the invoice deleted elsewhere": {
    code: `export const drop = async (ctx, id) => { await ctx.db.delete("invoices", id); };`,
    guard: "record-deletes",
  },
  "the local day with options that name no zone": {
    code: `const DAY = { day: "2-digit" }; export const today = () => new Date().toLocaleDateString("en-CA", DAY);`,
    guard: "local-clock",
    path: "src/lib/portal/noZone.ts",
  },
  "the trip's dates taken apart in a retention job": {
    code: "export const end = (job) => { const { travelEndDate } = job; return travelEndDate; };",
    guard: "trip-end",
    path: "convex/crm/retention/apart.ts",
  },
  "the UTC day by toJSON": {
    code: "export const today = (now: number) => new Date(now).toJSON().slice(0, 10);",
    guard: "utc-day",
  },
  "the write method kept for later": {
    code: "export const later = (ctx) => { const write = ctx.db.patch; return write; };",
    guard: "unnamed-table",
  },
  "today written the Canadian way": {
    code: `export const today = () => new Date().toLocaleDateString("en-CA");`,
    guard: "local-clock",
    path: "src/lib/portal/canadianDay.ts",
  },
} satisfies Record<string, Sample>;

export const CORRECT_CODE = {
  "a booking read by every linked id": {
    code: `export const mine = async (ctx, identity) => { const ids = await authorizedCustomerIdentityIds(ctx, identity); return await Promise.all(ids.map((id) => ctx.db.query("bookings").withIndex("by_userId", (q) => q.eq("userId", id)).collect())); };`,
  },
  "a booking read by the id on its link": {
    code: `export const mine = async (ctx, link) => await ctx.db.query("bookings").withIndex("by_userId", (q) => q.eq("userId", link.canonicalAuthUserId)).collect();`,
  },
  "a booking's own note": {
    code: `export const note = async (ctx, id, text) => { await ctx.db.patch("bookings", id, { note: text }); };`,
  },
  "a button off by another name for what its press checks": {
    code: `export const Save = ({ busy, save }) => { const off = busy; return <button aria-disabled={off || undefined} onClick={() => { if (busy) { return; } save(); }} type="button">Save</button>; };`,
    path: "src/components/portal/OffByName.tsx",
  },
  "a button off by its own attribute": {
    code: `export const Save = ({ busy, save }) => <button className={busy ? "cursor-not-allowed" : ""} disabled={busy} onClick={() => save()} type="button">Save</button>;`,
    path: "src/components/portal/OffByAttribute.tsx",
  },
  "a button that is off and stays still": {
    code: `export const Send = ({ busy }) => <button className="transition-[background-color,scale] not-disabled:active:scale-95" disabled={busy} type="submit">Send</button>;`,
    path: "src/components/auth/StaysStill.tsx",
  },
  "a button that is off for two reasons its press knows": {
    code: `export const Save = ({ busy, rows, save }) => { const off = busy || rows.length === 0; const press = () => { if (busy || rows.length === 0) { return; } save(); }; return <button aria-disabled={off || undefined} onClick={press} type="button">Save</button>; };`,
    path: "src/components/portal/OffTwice.tsx",
  },
  "a button whose press checks first": {
    code: `export const Save = ({ busy, save }) => { const press = () => { if (busy) { return; } save(); }; return <button aria-disabled={busy || undefined} onClick={press} type="button">Save</button>; };`,
    path: "src/components/portal/ChecksFirst.tsx",
  },
  "a button whose press is handed in": {
    code: `export const Save = ({ busy, onPress }) => <button aria-disabled={busy || undefined} onClick={onPress} type="button">Save</button>;`,
    path: "src/components/portal/HandedIn.tsx",
  },
  "a button with a class that never looks off": {
    code: `export const Tab = ({ active, pick }) => <button className={active ? "font-bold" : "font-medium"} onClick={() => pick()} type="button">Tab</button>;`,
    path: "src/components/portal/Tab.tsx",
  },
  "a button with classes for when it is off": {
    code: `export const Plain = ({ pick }) => <button className="disabled:cursor-not-allowed disabled:opacity-50" onClick={() => pick()} type="button">Go</button>;`,
    path: "src/components/portal/PlainOff.tsx",
  },
  "a calendar asked for the month it shows": {
    code: "export const shown = (calendar) => calendar.getMonth(); export const named = (api, id) => api.getDay(id);",
    path: "src/lib/portal/calendarShown.ts",
  },
  "a calendar moved by a month": {
    code: `export const Next = ({ calendar, month }) => <button onClick={() => calendar.setMonth(month + 1)} type="button">Next</button>;`,
    path: "src/lib/portal/calendarMonth.tsx",
  },
  "a checked day after an early return, by its field": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (job: { travelStartDate?: string }) => { if (!job.travelStartDate || !isCalendarDate(job.travelStartDate)) { return null; } return Date.parse(\`${D}{job.travelStartDate}T00:00:00+05:30\`); };`,
  },
  "a checked day joined on with a plus": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (day: string) => isCalendarDate(day) ? Date.parse(day + "T00:00:00+05:30") : null;`,
  },
  "a checked day that may be missing": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (row: { date?: string }) => isCalendarDate(row.date ?? "") ? Date.parse(\`${D}{row.date}T00:00:00+05:30\`) : null;`,
  },
  "a checked day with its own time": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (day: string, time: string) => isCalendarDate(day) && /^\\d\\d:\\d\\d$/.test(time) ? Date.parse(\`${D}{day}T${D}{time}:00+05:30\`) : null;`,
  },
  "a color of the theme, and Tailwind's own": {
    beside: THEME,
    code: `export const Days = ({ days }) => <p className="bg-slate-50 text-brand-dark text-balance">{days}</p>;`,
    path: "src/components/portal/KnownColors.tsx",
  },
  "a container that asks for the one around it": {
    code: `export const Trip = ({ rows }) => <div className="@container"><section className="@container @lg:p-6"><ul className="grid @md:grid-cols-2">{rows}</ul></section></div>;`,
    path: "src/components/portal/TripParts.tsx",
  },
  "a container whose children ask for its width": {
    code: `export const Trip = ({ rows }) => <div className="@container *:@md:p-2">{rows}</div>;`,
    path: "src/components/portal/TripChildren.tsx",
  },
  "a date picker told its day": {
    code: "export const pick = (picker, day) => { picker.setDate(day); };",
    path: "src/lib/portal/pickerDay.ts",
  },
  "a day a helper of ours made, read at its start in India": {
    code: `import { assertReferenceDate, indiaCalendarDate, shiftCalendarDate } from "./referenceTimePolicy"; export const starts = (now: number, day: string) => [Date.parse(\`${D}{indiaCalendarDate(now)}T00:00:00+05:30\`), Date.parse(\`${D}{shiftCalendarDate(indiaCalendarDate(now), 1)}T00:00:00+05:30\`), new Date(\`${D}{assertReferenceDate(day)}T00:00:00+05:30\`)];`,
  },
  "a day counted in India": {
    code: `import { indiaCalendarDate, shiftCalendarDate } from "./referenceTimePolicy"; export const nextWeek = (now: number) => shiftCalendarDate(indiaCalendarDate(now), 7);`,
  },
  "a day cut out after moving to India's clock": {
    code: "export const day = (now: number) => new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10);",
  },
  "a day that proves itself by being written back": {
    code: `export const isReal = (day: string) => new Date(\`${D}{day}T00:00:00Z\`).toISOString().slice(0, 10) === day;`,
  },
  "a day the India helper made, read back": {
    code: `import { indiaCalendarDate } from "./referenceTimePolicy"; export const start = (now: number) => Date.parse(indiaCalendarDate(now));`,
  },
  "a day the server has refused to take unchecked": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (args: { today: string }) => { const today = assertReferenceDate(args.today); return Date.parse(\`${D}{today}T00:00:00+05:30\`); };`,
  },
  "a day whose check has a name": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (day: string) => { const isReal = isCalendarDate(day); if (!isReal) { return null; } return new Date(\`${D}{day}T23:59:59+05:30\`).getTime(); };`,
  },
  "a day worked out with Date.UTC": {
    code: "export const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);",
  },
  "a deletion job that asks about a whole Job Card": {
    code: `import { jobCardTripEndDate } from "./lib/retentionSchedule"; export const end = (job, batches) => jobCardTripEndDate(job, batches);`,
    path: "convex/crm/passportScanRetention.ts",
  },
  "a deletion job that goes by when a row was made": {
    code: "export const isOld = (row, cutoff) => row.createdAt < cutoff.startMs;",
    path: "convex/crm/retention/activity.ts",
  },
  "a failed close that the code after it reads": {
    code: `export const close = async (link) => { const reply = await cancelLink(link).catch(() => null); return reply ?? "unknown"; };`,
    path: "src/lib/paymentLinks/close.ts",
  },
  "a failure explained right above": {
    code: `export const warm = (id) => {
  // When this fails the page makes its own copy.
  saveWarmCopy(id).catch(() => null);
};`,
    path: "src/lib/portal/above.ts",
  },
  "a failure shown": {
    code: `export const go = (id) => { deleteTicket(id).catch((error) => toast.error(mapMutationError(error, "Unable to delete."))); };`,
    path: "src/lib/portal/shown.ts",
  },
  "a failure that is right to pass over, with the reason": {
    code: `export async function warm(id) { try { await saveWarmCopy(id); } catch { // The page makes its own copy when this one is missing.
} }`,
    path: "src/lib/portal/reason.ts",
  },
  "a failure thrown on": {
    code: `export async function save(row) { try { await saveRow(row); } catch (error) { throw new Error("Not saved", { cause: error }); } }`,
    path: "src/lib/portal/thrown.ts",
  },
  "a fixed time written out": {
    code: `export const LAUNCH = Date.parse("2026-12-01T06:00:00Z");`,
  },
  "a form field called startDate": {
    code: "export const pick = (form, day) => { form.startDate.setDate(day); };",
    path: "src/lib/portal/formField.ts",
  },
  "a helper lookup called for each id": {
    code: `const profileOf = (ctx, authUserId) => ctx.db.query("userProfiles").withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId)).first();
export const all = async (ctx, identityIds) => await Promise.all(identityIds.map((id) => profileOf(ctx, id)));`,
  },
  "a helper of this file whose callers say what they write": {
    code: `async function step(ctx, id, patch: Partial<Doc<"travellers">>) { const written = { ...patch, updatedAt: 1 }; await ctx.db.patch("travellers", id, written); }
export const approve = async (ctx, id) => { await step(ctx, id, { visaStatus: "Approved" }); };`,
  },
  "a helper only Node actions use": {
    beside: {
      "convex/crm/nodeOnlyAction.ts": `"use node";\nimport { bytesOf } from "./nodeOnlyHelper";\nexport const run = bytesOf;\n`,
    },
    code: "export const bytesOf = (text: string) => Buffer.from(text);",
    path: "convex/crm/nodeOnlyHelper.ts",
  },
  "a looked-up name taken out of the arguments": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = new Set(["a"]); export const pick = mutation({ args: { templateName: v.string() }, handler: async (_ctx, { templateName }) => KNOWN.has(templateName) });`,
  },
  "a lookup by a fixed test id": {
    code: `export const seed = (ctx) => ctx.db.query("userProfiles").withIndex("by_authUserId", (q) => q.eq("authUserId", "seed-user")).first();`,
  },
  "a loop over every id": {
    code: `export const erase = async (ctx, ids) => { for (const id of ids) { await ctx.db.query("bookings").withIndex("by_userId", (q) => q.eq("userId", id)).first(); } };`,
  },
  "a Map called database": {
    code: "export const forget = (database: Map<string, number>, id: string) => { database.delete(id); };",
  },
  "a name asked of an object": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = { a: 1 }; export const pick = mutation({ args: { templateName: v.string() }, handler: async (_ctx, args) => Object.hasOwn(KNOWN, args.templateName) });`,
  },
  "a name held against a pattern with a longest length": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values"; export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { if (!/^[a-z ]{1,80}$/.test(args.name)) { throw new Error("Not a name"); } return await ctx.db.insert("offices", { name: args.name }); } });`,
  },
  "a name held against a pattern with a longest length, kept in a constant": {
    code: String.raw`import { mutation } from "../_generated/server"; import { v } from "convex/values"; const NAME = /^\p{L}[\p{L}+*. -]{0,79}$/u; export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { if (!NAME.test(args.name)) { throw new Error("Not a name"); } return await ctx.db.insert("offices", { name: args.name }); } });`,
  },
  "a name in a function only the server calls": {
    code: `import { internalMutation } from "../_generated/server"; import { v } from "convex/values";
export const keep = internalMutation({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: args.name }) });`,
  },
  "a name limited by a helper here": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
function cleanName(name: string) { const text = name.trim(); if (text.length > 80) { throw new Error("Too long"); } return text; }
export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: cleanName(args.name) }) });`,
  },
  "a name limited by a helper of a helper": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
function checkChosen(text: string) { if (text.length > 30) { throw new Error("Too long"); } return text; }
function checkedName(given: string) { return checkChosen(given.trim()); }
export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: checkedName(args.name) }) });`,
  },
  "a name limited in a helper with the limit written first": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
function checked(text: string) { if (80 < text.trim().length) { throw new Error("Too long"); } return text; }
export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: checked(args.name) }) });`,
  },
  "a name limited in a save made by a helper of our own": {
    code: `import { v } from "convex/values"; import { internalMutation, mutation } from "../_generated/server"; import { boundedText } from "../lib/boundedText";
function seen(definition) { return mutation(definition); } const inside = (definition) => internalMutation(definition);
export const make = seen({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: boundedText(args.name, "The office name") }) });
export const keep = inside({ args: { title: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { title: args.title }) });`,
  },
  "a name limited when there is one": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values"; const LONGEST = 80;
export const make = mutation({ args: { name: v.optional(v.string()) }, handler: async (ctx, args) => { if ((args.name?.length ?? 0) > LONGEST) { throw new Error("Too long"); } return await ctx.db.insert("offices", { name: args.name }); } });`,
  },
  "a name limited where it is saved": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { const name = args.name.trim(); if (name.length > 80) { return null; } return await ctx.db.insert("offices", { name }); } });`,
  },
  "a name limited with the limit written first": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values"; const LONGEST = 80;
export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { if (LONGEST < args.name.length) { return null; } return await ctx.db.insert("offices", { name: args.name }); } });`,
  },
  "a name read out of a table of words": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const WORDS: Record<string, string> = { a: "A" }; export const pick = mutation({ args: { templateName: v.string() }, handler: async (_ctx, args) => WORDS[args.templateName] ?? null });`,
  },
  "a name that chooses a case": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const pick = mutation({ args: { templateName: v.string() }, handler: async (_ctx, args) => { switch (args.templateName) { case "a": return 1; default: return 0; } } });`,
  },
  "a name that finds a row by its index": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const pick = mutation({ args: { clientName: v.string() }, handler: async (ctx, { clientName }) => await ctx.db.query("clients").withIndex("by_name", (q) => q.eq("name", clientName)).first() });`,
  },
  "a name that is only looked up": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = new Map([["a", 1]]); export const pick = mutation({ args: { templateName: v.string() }, handler: async (_ctx, args) => { const found = KNOWN.get(args.templateName); if (!found) { throw new Error("Unknown"); } return found; } });`,
  },
  "a name through the shared helper": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values"; import { boundedText } from "../lib/boundedText";
export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: boundedText(args.name, "The office name") }) });`,
  },
  "a name trimmed and then looked up": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = new Map([["a", 1]]); export const pick = mutation({ args: { templateName: v.string() }, handler: async (_ctx, args) => { const wanted = args.templateName.trim().toLowerCase(); return KNOWN.get(wanted) ?? null; } });`,
  },
  "a new ticket without a seat": {
    code: `import { insertWithE2eOwnership } from "./lib/e2eOwnership"; export const add = async (ctx) => await insertWithE2eOwnership(ctx, "tickets", { seatNumber: "", ticketStatus: "Issued" });`,
  },
  "a page left by its router": {
    code: `export async function leave(router) { try { await router.replace("/portal"); } catch { return null; } }`,
    path: "src/lib/portal/leavePage.ts",
  },
  "a picked parameter without the fields": {
    code: `export const keep = async (ctx, id, patch: Pick<Doc<"travellers">, "hasPassportScan">) => { await ctx.db.patch("travellers", id, { ...patch, updatedAt: 1 }); };`,
  },
  "a picker handed in as today": {
    code: "export const reset = (today) => { today.setMonth(4); };",
    path: "src/lib/portal/pickerToday.ts",
  },
  "a picture that cannot be read": {
    code: "export async function sizeOf(file) { try { const picture = await createImageBitmap(file); return picture.width; } catch { return null; } }",
    path: "src/lib/portal/pictureSize.ts",
  },
  "a rename that only shares a word": {
    code: "export const patchNotes = (row) => ({ ...row, contactNo: row.contactNo });",
  },
  "a retention job that asks for the trip's end": {
    code: `import { travellerTripEndDate } from "./lib/retentionSchedule"; export const end = (job, batch) => travellerTripEndDate(job, batch);`,
    path: "convex/crm/retention/scans.ts",
  },
  "a rule in the owner's own file": {
    beside: { "convex/customerTripInvites.ts": INVITES },
    code: `import { endInviteOnEmailChange } from "../customerTripInvites"; export const edit = async (ctx, id, email) => { await ctx.db.patch("travellers", id, { email }); await endInviteOnEmailChange(); };`,
    path: "convex/crm/travellers.ts",
  },
  "a rupee sign where the row is in rupees": {
    code: `export const words = (row) => (row.currency === "INR" ? "₹" + row.amount : row.currency + " " + row.amount);`,
    path: "src/lib/portal/rupeeRow.ts",
  },
  "a setting put on a request that only reads": {
    code: `export async function read(headers, url) { try { return await ask(url, headers.set("accept", "application/json")); } catch { return null; } }`,
    path: "src/lib/portal/readHeaders.ts",
  },
  "a size and a number are not names": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
export const make = mutation({ args: { fileSize: v.number(), kind: v.literal("pdf") }, handler: async () => null });`,
  },
  "a slow read written to the log": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const list = query({ args: {}, handler: async (ctx) => { const began = Date.now(); const rows = await ctx.db.query("offices").take(5); const took = Date.now() - began; if (took > 500) { console.warn(\`slow ${D}{took}\`); } return rows; } });`,
  },
  "a spread from a helper elsewhere that names none of the fields": {
    beside: {
      "convex/crm/editorStamp.ts":
        "export function editorStamp(access) {\n  return { updatedBy: access.name };\n}\n",
    },
    code: `import { editorStamp } from "./editorStamp"; export const tick = async (ctx, id, access) => { await ctx.db.patch("jobCards", id, { done: true, ...editorStamp(access) }); };`,
  },
  "a stored time cut to its hour": {
    code: `export const hour = (at: number) => new Date(at).toISOString().replace("T", " ");`,
  },
  "a stored time cut to its minute": {
    code: "export const minute = (at: number) => new Date(at).toISOString().slice(0, 16);",
  },
  "a text helper that cannot fail in silence": {
    code: "export function readJson(text) { try { return JSON.parse(text); } catch { return null; } }",
    path: "src/lib/portal/readJson.ts",
  },
  "a ticket group changed in everything but its seats": {
    code: `export const keep = async (ctx, id, pnr: { airline: string; seats: number }) => { const { seats, ...details } = pnr; await ctx.db.patch("pnrs", id, details); };`,
  },
  "a time that is logged as a field": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const list = query({ args: {}, handler: async (ctx) => { const began = Date.now(); const rows = await ctx.db.query("offices").take(5); console.log("list", { rows: rows.length, took: Math.round(Date.now() - began) }); return rows; } });`,
  },
  "a time that is logged as JSON": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const list = query({ args: {}, handler: async (ctx) => { const began = Date.now(); const rows = await ctx.db.query("offices").take(5); console.info(JSON.stringify({ tookMs: Date.now() - began })); return rows; } });`,
  },
  "a traveller written through the wrappers that mark changes": {
    code: `import { withChangeMarks } from "./lib/changeMarks"; import { withoutIdleTime } from "./lib/unchangedRow";
export const room = async (ctx, id, guest) => { const patch = { roomType: "Twin" }; await ctx.db.patch("travellers", id, withChangeMarks(ctx, guest, patch)); await ctx.db.patch("travellers", id, withoutIdleTime(guest, { ...patch, updatedAt: 1 })); };`,
  },
  "a traveller written with one part of what a helper elsewhere answers": {
    beside: {
      "convex/crm/passportCopiesOf.ts":
        "export async function passportCopiesOf(row) {\n  return { isThere: Boolean(row), marks: { passportDetailsOnly: true } };\n}\n",
    },
    code: `import { passportCopiesOf } from "./passportCopiesOf";
async function marksOf(row) { const { marks } = await passportCopiesOf(row); return { passportCheckStatus: "pending", ...marks }; }
export const repair = async (ctx, id, row) => { const copies = row ? await passportCopiesOf(row) : null; await ctx.db.patch("travellers", id, { ...(await marksOf(row)), ...copies?.marks }); };`,
  },
  "a trip's dates shown on a screen": {
    code: "export const Dates = ({ job }) => <p>{job.travelStartDate} {job.travelEndDate}</p>;",
    path: "src/components/portal/TripDates.tsx",
  },
  "a web API Convex has": {
    code: `import { action } from "../_generated/server"; export const digest = action({ args: {}, handler: async () => { const bytes = new TextEncoder().encode(process.env.NAME ?? ""); return await crypto.subtle.digest("SHA-256", bytes); } });`,
  },
  "a web address changed on the way to a question": {
    code: `export async function read(url) { try { return await ask(url.replace("http:", "https:")); } catch { return null; } }`,
    path: "src/lib/portal/askAddress.ts",
  },
  "a word that is also a Node global": {
    code: "export const words = (document: { title: string }, window: number) => document.title.repeat(window);",
  },
  "an action that says use node": {
    code: `"use node";\nimport { createHash } from "node:crypto"; export const hash = (text) => createHash("sha256").update(Buffer.from(text)).digest("hex");`,
  },
  "an amount in its own currency": {
    code: `import { formatMoney } from "../lib/money"; export const words = (row) => formatMoney(row.amount, row.currency);`,
  },
  "an amount of an invoice": {
    code: `import { formatMoney } from "../lib/money"; export const words = (row) => formatMoney(row.balanceAmount);`,
  },
  "an amount that is a count": {
    code: `export const words = (row) => \`INR price list, ${D}{row.amount} rows\`;`,
  },
  "an instant without its last letter": {
    code: "export const stamp = (at: number) => new Date(at).toISOString().slice(0, -1);",
  },
  "an invoice total beside its invoices": {
    code: `import { formatMoney } from "@convex/lib/money"; export const Overdue = ({ data }) => <ul title={formatMoney(data.amount)}>{data.rows.slice(0, 5).map((invoice) => <li key={invoice.id}>{formatMoney(invoice.balanceAmount)}</li>)}</ul>;`,
    path: "src/components/portal/Overdue.tsx",
  },
  "an unknown name said back in the refusal": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; const KNOWN = new Map([["a", 1]]); export const pick = mutation({ args: { templateName: v.string() }, handler: async (_ctx, args) => { const found = KNOWN.get(args.templateName); if (!found) { throw new Error(\`No template ${D}{args.templateName}\`); } return found; } });`,
  },
  "money in the currency of the row, by Intl": {
    code: `export const words = (row) => new Intl.NumberFormat("en-IN", { currency: row.currency, style: "currency" }).format(row.amount);`,
  },
  "rupees after a row in another currency has left": {
    code: `import { formatMoney } from "@convex/lib/money"; export const words = (booking) => { if (booking.currency !== "INR") { return ""; } return formatMoney(booking.totalAmount); };`,
    path: "src/lib/portal/rupeesAfter.ts",
  },
  "rupees for a row that has no other currency": {
    code: `export const words = (row) => { const currency = row.currency ?? "INR"; return currency === "INR" ? \`₹${D}{row.amount}\` : \`${D}{currency} ${D}{row.amount}\`; };`,
    path: "src/lib/portal/rupeesDefault.ts",
  },
  "rupees in their own case": {
    code: `import { formatMoney } from "@convex/lib/money"; export const words = (row) => { switch (row.currency) { case "INR": return formatMoney(row.amount); default: return formatMoney(row.amount, row.currency); } };`,
    path: "src/lib/portal/rupeesCase.ts",
  },
  "the clock in a helper only a mutation runs": {
    code: `import { mutation } from "../_generated/server";
const stamp = () => Date.now(); export const save = mutation({ args: {}, handler: async (ctx) => await ctx.db.insert("rows", { at: stamp() }) });`,
  },
  "the clock in a mutation beside a query": {
    code: `import { mutation, query } from "../_generated/server";
export const save = mutation({ args: {}, handler: async (ctx) => await ctx.db.insert("rows", { at: Date.now() }) });
export const list = query({ args: {}, handler: async (ctx) => await ctx.db.query("rows").take(5) });`,
  },
  "the clock in an internal query an action asks once": {
    code: `import { internalQuery } from "../_generated/server";
export const due = internalQuery({ args: {}, handler: async (ctx) => await ctx.db.query("rows").withIndex("by_at", (q) => q.lte("at", Date.now())).take(5) });`,
  },
  "the clock that times a log line in a query": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const list = query({ args: {}, handler: async (ctx) => { const began = Date.now(); const rows = await ctx.db.query("offices").take(5); console.log("took", Date.now() - began); return rows; } });`,
  },
  "the Drive file of a passport": {
    code: `export const inDrive = async (ctx, id, driveFileId) => { await ctx.db.patch("passportDetails", id, { driveFileId }); };`,
  },
  "the day after a checked day": {
    code: `import { calendarDayMs } from "./referenceTimePolicy"; export const next = (day: string) => { const ms = calendarDayMs(day); return ms === null ? null : new Date(ms + 86_400_000).toISOString().slice(0, 10); };`,
  },
  "the helper that reads the trip's dates": {
    code: "export const tripDates = (job) => [job.travelStartDate, job.travelEndDate];",
    path: "convex/crm/lib/retentionSchedule.ts",
  },
  "the links of a sign-in id": {
    code: `export const links = (ctx, id) => ctx.db.query("authIdentityLinks").withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", id)).take(5);`,
  },
  "the only allowed Node module": {
    code: `import { AsyncLocalStorage } from "node:async_hooks"; export const store = new AsyncLocalStorage();`,
  },
  "the server's clock beside the time it is told": {
    code: `import { query } from "../_generated/server"; import { v } from "convex/values";
export const link = query({ args: { referenceNow: v.number() }, handler: async (ctx, args) => { const row = await ctx.db.query("links").first(); return row.expiresAt > args.referenceNow && row.expiresAt > Date.now(); } });`,
  },
  "the start of a checked day in India": {
    code: `import { isCalendarDate } from "./referenceTimePolicy"; export const start = (day: string) => isCalendarDate(day) ? Date.parse(\`${D}{day}T00:00:00+05:30\`) : null; export const from = (day: string) => { if (!isCalendarDate(day)) { return null; } return new Date(\`${D}{day}T00:00:00+05:30\`); };`,
  },
  "the start of a trip's checked day in India": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const at = (trip: { startDate: string }) => isCalendarDate(trip.startDate) ? Date.parse(\`${D}{trip.startDate}T00:00:00+05:30\`) : null;`,
  },
  "the time given to a query": {
    code: `import { query } from "../_generated/server"; import { v } from "convex/values";
export const open = query({ args: { now: v.number() }, handler: async (ctx, args) => new Date(args.now).toISOString() });`,
  },
  "the time now": {
    code: "export const age = (at: number) => Date.now() - at;",
  },
  "the time of day cut from a stored instant": {
    code: `export const clock = (at: number) => new Date(at).toISOString().slice(11); export const time = (at: number) => new Date(at).toISOString().split("T")[1];`,
  },
  "today in India by options made on the spot": {
    code: `const ZONE = { timeZone: "Asia/Kolkata" }; export const today = (options) => [new Date().toLocaleDateString("en-CA", { ...ZONE }), new Date().toLocaleDateString("en-CA", options)];`,
    path: "src/lib/portal/indiaSpread.ts",
  },
  "today in India with the time zone in a constant": {
    code: `const INDIA = { timeZone: "Asia/Kolkata" }; export const today = () => new Date().toLocaleDateString("en-CA", INDIA);`,
    path: "src/lib/portal/indiaConstant.ts",
  },
  "two names limited in one loop": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const keep = mutation({ args: { name: v.string(), title: v.string() }, handler: async (ctx, args) => { for (const text of [args.name, args.title]) { if (text.length > 80) { throw new Error("Too long"); } } return await ctx.db.insert("offices", { name: args.name }); } });`,
  },
} satisfies Record<string, Sample>;

export const KNOWN_ESCAPES = {
  "a button that only fades": {
    code: `export const Save = ({ busy }) => <button className={busy ? "opacity-50" : ""} onClick={() => saveTrip({})} type="button">Save</button>;`,
    path: "src/components/portal/Fades.tsx",
  },
  "a date read by a package": {
    code: `import { parse } from "date-kit"; export const when = (text: string) => parse(text);`,
  },
  // Without a type it may as well be a date picker, which has a setDate of its own.
  "a date without a type moved on the local clock": {
    code: "export const later = (day) => { day.setDate(5); };",
    path: "src/lib/portal/untypedDate.ts",
  },
  // Without types it looks like `new Date(row.at)` of a stored number, which is right and common.
  "a day field read by new Date": {
    code: "export const late = (job, now) => new Date(job.travelStartDate).getTime() < now;",
  },
  // `set` is mostly a Map, a header or a picture's source, and none of those can fail.
  "a failed save by a method that is only called set": {
    code: "export async function keep(cache, row) { try { await cache.set(row.id, row); } catch { return null; } }",
    path: "src/lib/portal/cacheSet.ts",
  },
  "a failure kept in a variable nobody reads": {
    code: "export async function save(row) { let failed; try { await saveRow(row); } catch (error) { failed = error; } }",
    path: "src/lib/portal/kept.ts",
  },
  // Two such places here give null to a caller that shows the failure. One file cannot tell them apart.
  "a form sent with fetch and its failure swallowed": {
    code: `export async function enquire(body) { try { await fetch("/api/enquiry", { body, method: "POST" }); } catch { return null; } }`,
    path: "src/lib/portal/enquire.ts",
  },
  "a mutation in the owner's file that forgets the rule itself": {
    code: `export const recount = async (ctx, id) => { await ctx.db.patch("pnrs", id, { issuedSeats: -1 }); };`,
    path: "convex/crm/ticketStatusPolicy.ts",
  },
  "a new wrapper handed the fields in a variable": {
    code: `import { keep } from "../lib/keep"; export const set = async (ctx, id) => { const next = { issuedSeats: 3 }; await keep(ctx, "pnrs", id, next); };`,
  },
  // The rule asks whether the file limits a field of this name, since a limit often sits in a helper.
  "a second name without a limit beside a limited one": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const a = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { if (args.name.length > 80) { throw new Error("x"); } return await ctx.db.insert("offices", { name: args.name }); } }); export const b = mutation({ args: { name: v.string() }, handler: async (ctx, args) => await ctx.db.insert("offices", { name: args.name }) });`,
  },
  "an amount passed on under a new name": {
    code: `import { formatMoney } from "../lib/money"; const words = (value) => formatMoney(value); export const line = (row) => words(row.amount);`,
  },
  "text called something other than a name": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
export const make = mutation({ args: { remark: v.string() }, handler: async (ctx, args) => await ctx.db.insert("notes", { remark: args.remark }) });`,
  },
  // Kept without a limit on purpose: nobody here knows what the phone app has saved in them.
  "the bio and the home city of a Sacred Bharat profile": {
    code: `import { mutation } from "../_generated/server"; import { v } from "convex/values";
export const save = mutation({ args: { bio: v.string(), homeCity: v.string() }, handler: async (ctx, args) => await ctx.db.insert("sacredBharatProfiles", { bio: args.bio, homeCity: args.homeCity }) });`,
  },
  "the clock read in a helper from another file": {
    beside: { "convex/lib/isPast.ts": "export const isPast = (at: number) => at < Date.now();\n" },
    code: `import { query } from "../_generated/server"; import { isPast } from "../lib/isPast"; export const late = query({ args: {}, handler: async (_ctx) => isPast(5) });`,
  },
} satisfies Record<string, Sample>;

/**
 * Code that can be right and is refused all the same, because one file does not show that it is.
 * `instead` is the short way round. None of these is a reason to switch a guard off.
 */
export const REFUSED_THOUGH_CORRECT = {
  "a greeting by the reader's own clock": {
    code: `export const greeting = () => (new Date().getHours() < 12 ? "Good morning" : "Good evening");`,
    guard: "local-clock",
    instead: "Right when meant so. Ask the owner to list the file with that reason.",
    path: "src/lib/portal/greeting.ts",
  },
  "a month drawn on the reader's own clock": {
    code: "export const first = (year: number, month: number) => new Date(year, month, 1);",
    guard: "local-clock",
    instead: "Work it out with Date.UTC and read it with the getUTC methods.",
    path: "src/lib/portal/monthGrid.ts",
  },
  "a name limited by a helper whose name does not say so": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; import { tidy } from "./tidy"; export const make = mutation({ args: { name: v.string() }, handler: async (ctx, args) => { const name = tidy(args); return await ctx.db.insert("offices", { name }); } });`,
    guard: "bounded-text",
    instead: "Read it with boundedText(args.name, ...).",
  },
  "a query that only asks the clock whether a switch is on": {
    code: `import { mutation, query } from "../_generated/server"; import { v } from "convex/values"; export const page = query({ args: {}, handler: async (ctx) => (await controlOf(ctx, { at: Date.now() })).enabled });`,
    guard: "query-clock",
    instead: "Take referenceNow from the screen and check it with assertReferenceNow.",
  },
  "a record of any table deleted by its id": {
    code: "export const drop = async (ctx, row) => { await ctx.db.delete(row._id); };",
    guard: "unnamed-table",
    instead: 'Name the table: ctx.db.delete("offices", row._id).',
  },
  "a staff member looked up by the id they signed in with": {
    code: `export const me = async (ctx, access) => await ctx.db.query("staffUsers").withIndex("by_authUserId", (q) => q.eq("authUserId", access.authUserId)).first();`,
    guard: "linked-identities",
    instead:
      "Use the staff record that requireStaff has read already, or linkedIdentities(ctx, id).",
  },
  "a stored instant read and then checked": {
    code: "export const at = (text: string) => { const ms = Date.parse(text); return Number.isNaN(ms) ? null : ms; };",
    guard: "raw-date-parse",
    instead: "instantMs(text) does both.",
  },
  "days checked in one callback and read in the next": {
    code: `import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy"; export const all = (days: string[]) => days.filter((day) => isCalendarDate(day)).map((day) => Date.parse(\`${D}{day}T00:00:00+05:30\`));`,
    guard: "raw-date-parse",
    instead: "Check and read in one callback, with flatMap.",
  },
} satisfies Record<string, Sample & { instead: string }>;
