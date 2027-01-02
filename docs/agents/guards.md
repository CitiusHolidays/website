# Guards: what each one stops and what to do

A guard is a lint rule made from a fault this project has had. The rules live in
`tools/oxlint/citius/`. They run in `bun run lint`, before every commit, and after an edit in Claude
Code, always on product code only (`src/`, `convex/`), never on tests.

## When a guard speaks

1. Read the message. It names the helper or the file to use instead. Use it.
2. If the code is right and the guard is wrong, fix the guard and add your case to `CORRECT_CODE` in
   `config/guards/samples.ts`. Do not switch the rule off in the file.
3. Never raise a count in `allowances.json` to get past. The owner reviews every change to it.

## The guards

| Name | Stops | Use instead |
| --- | --- | --- |
| `pnr-issued-seats` | Writing a PNR's issued seats | `convex/crm/ticketStatusPolicy.ts` |
| `pnr-total-seats` | Writing a PNR's total seats | `convex/crm/pnrCommands.ts` |
| `ticket-seats` | Writing which seat a traveller has | `convex/crm/seatCommands.ts` |
| `traveller-contact` | Writing a traveller's phone or email, which must end the old invite | `convex/crm/travellers.ts` |
| `order-status` | Writing the Sales, Contracting or Pipeline status of an order | `convex/crm/queryCommands.ts` |
| `job-card-dates` | Writing a Job Card's trip dates, which decide when passports are deleted | `convex/crm/jobCardCommands.ts` |
| `batch-dates` | The same for a Travel Batch | `convex/crm/jobCardTravelBatchCommands.ts` |
| `expense-decision` | Writing what Finance decided on an expense, or whether it was paid back | `convex/crm/expenseDecision.ts` |
| `passport-details` | Writing a passport's number and dates, or the note that the visa desk checked them | `convex/crm/passportDetailsWrite.ts` |
| `trip-end` | A deletion job working out by itself when a trip ended | `travellerTripEndDate`, `jobCardTripEndDate` |
| `invoice-money` | Writing an invoice's amounts | `convex/crm/invoiceCommands.ts` |
| `booking-money` | Writing what a booking costs, has paid or was refunded | `convex/bookings.ts` |
| `payment-link-money` | Writing a payment link's amount or status | `convex/crm/paymentLinkLedger.ts` |
| `unbooked-payment` | Writing a payment that no booking has | `convex/unbookedPayments.ts` |
| `staff-sign-in` | Writing which sign-in or email a staff member has | `convex/crm/staff.ts` |
| `traveller-phones` | Writing who agreed to phone messages, or the STOP of a number | `convex/lib/customerPhoneConsent.ts` |
| `kept-stop` | Writing the STOP that stays when a traveller is deleted | `convex/lib/customerPhoneStops.ts` |
| `record-deletes` | Deleting a record away from the code that clears what hangs off it | The function the message names for your case |
| `unnamed-table` | A write whose table no guard can see | Name the table in the call |
| `raw-date-parse` | Reading a date without checking it (2030-02-31 becomes 3 March) | `calendarDayMs`, `instantMs` |
| `local-clock` | Taking the day from the clock of whichever computer runs the code | `indiaCalendarDate`, `shiftCalendarDate` |
| `utc-day` | Cutting the day out of a UTC time, a day early before 05:30 in India | `indiaCalendarDate` |
| `linked-identities` | Looking a person up by one sign-in id when they can have several | `authorizedCustomerIdentityIds` in a request, `linkedIdentities` for a stored id |
| `row-currency` | Showing an amount in rupees when its row has a currency | `formatMoney(row.amount, row.currency)` |
| `silent-failure` | A change that fails and tells nobody | Show it, log it, throw it on, or say in a comment why not |
| `query-clock` | A live Convex query that reads the clock, so its answer goes stale on an open screen | A `referenceNow` argument, or a field a scheduled mutation changes |
| `dead-look` | A button that looks switched off and still works | `disabled`, or an early return in the press |
| `press-when-off` | A button that still shrinks under the finger while it is switched off | `not-disabled:active:scale-…` |
| `jumpy-press` | A press or hover that jumps, because Tailwind 4's `scale-*` and `translate-*` are not `transform` | `transition-[background-color,scale]`, or `transition-transform` |
| `unknown-color` | A color class the theme does not have, which draws nothing | A color from `src/app/globals.css` |
| `own-container` | An element that asks for the width of its own `@container`, so its wide layout may never come | `@container` on an element around it |
| `convex-runtime` | Node features in a file Convex runs itself, which the tests cannot notice | A `"use node"` action, or a web API |
| `bounded-text` | A name or file type of any length in a public mutation or action | `boundedText`, `boundedFileName` |

`press-when-off`, `jumpy-press` and `unknown-color` come ready-made from the package `outtrue`, pinned
to one version and set up in `tools/oxlint/citius/rules/outtrue.ts`. They count and speak like the
others. A new version can find more or less, so read `bun run guards` after an upgrade.

The date helpers are in `convex/crm/referenceTimePolicy.ts`, the text ones in
`convex/lib/boundedText.ts`. Who owns which write is in `tools/oxlint/citius/owners.ts`.

## Old code

`tools/oxlint/citius/allowances.json` holds what was there before the guards: a count and a reason
for each file. The counts only go down. One hit more and the guard shows every hit in that file.

- `bun run guards` compares the list with the code. The full test run does too.
- `bun run guards -- --write` lowers the list after you fixed something. It never raises a count.
- A file you rename takes its entry along at the commit, with the same count.
- Amending the last commit with a rename by naming its files leaves the list out: `git add tools/oxlint/citius/allowances.json` too.
- An entry that starts with KNOWN FAULT is real and reported. Fixing it is welcome.

## What a guard cannot see

It reads one file at a time and does not know types. A new wrapper handed its fields in a variable, a
date read by a package, a caught error kept and never read, an amount passed on under a new name, and
a rule forgotten inside the owner's own file all get past. So does a class put together from pieces,
as `text-${color}` is. `KNOWN_ESCAPES` in
`config/guards/samples.ts` lists them. A silent guard is not a proof.

## Checks at a commit, and the second reader

- `bun run guards:quick` runs the guards on changed files. A commit is judged by what is staged, not
  by what else is in the folder. Git runs it together with
  formatting and React Doctor, for every tool alike.
- When a change needs a second reader, and what that reader looks at: [second-reader.md](second-reader.md).
