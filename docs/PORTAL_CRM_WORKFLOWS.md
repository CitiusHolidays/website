# Portal CRM workflows

This doc records the current Citius Connect behavior implemented across recent portal and Convex commits. It is intentionally operational: the role matrix explains who can access things, and this file explains how the main workflows move.

## Main source files

| Workflow area | Primary files |
| --- | --- |
| Portal routing and list views | `src/components/portal/PortalWorkspace.tsx` |
| Shared portal state and Convex hooks | `src/components/portal/usePortalWorkspaceState.ts` |
| Bounded route data and navigation measurements | `src/components/portal/workspace/usePortalWorkspaceData.ts`, `src/lib/portal/navigationPerformance.ts` |
| Shared lists, actions, and pagination | `src/components/portal/SelectableDataTable.tsx`, `src/components/portal/PortalActionMenu.tsx`, `src/components/portal/QueryRowActions.tsx` |
| Record drawer | `src/components/portal/record/`, `src/lib/portal/recordLink.ts` |
| Pipeline board, stage bar and calendar | `src/components/portal/pipeline/`, `src/components/portal/workspace/stageBar/`, `src/components/portal/workspace/queryCalendar/` |
| Forms and their checks | `src/components/portal/PortalForm.tsx`, `src/components/portal/PortalUnsavedChanges.tsx`, `src/lib/portal/modalLifecycle.js`, `src/lib/portal/modalCommandExecutor.ts` |
| Query team assignment | `convex/crm/queryTeamAssignment.ts`, `src/lib/portal/permissions.js` |
| Sales Decision and Confirmed Offer | `convex/crm/queryCommands.ts`, `convex/crm/queryStatusPolicy.ts`, `convex/crm/confirmedOffer.ts` |
| Replay-safe command receipts | `convex/crm/commandReceipts.ts`, `src/components/portal/workspace/usePortalWorkspaceMutations.ts` |
| Job cards and downstream operations | `convex/crm/jobCards.ts`, `src/components/portal/jobCard/JobCardCommandCenter.tsx` |
| Traveller app tab and Destination pages | `src/components/portal/travellerApp/`, `src/components/portal/destinations/` |
| Spreadsheet import/export | `src/lib/portal/spreadsheetImports.ts`, `src/lib/portal/spreadsheetExports.ts`, `convex/crm/imports.ts`, `convex/crm/importActions.ts` |
| Notifications | `convex/crm/activity.ts`, `convex/crm/notificationReads.ts`, `convex/crm/notificationSummary.ts`, `convex/crm/notificationEmails.ts`, `convex/crm/notificationEmailDetails.ts` |
| Notification delivery ledger | `convex/crm/notificationEmailLedger.ts` |
| Leave | `convex/crm/leave.ts`, `convex/crm/leaveApprovers.ts`, `convex/crm/leavePolicy.ts`, `convex/crm/leaveLapse.ts` |
| Expenses and finance | `convex/crm/finance.ts`, `convex/crm/expenseAttachments.ts`, `convex/crm/expenseAttachmentActions.ts` |
| Saved views and command palette | `convex/crm/savedViews.ts`, `src/lib/portal/savedViews.js`, `src/components/portal/PortalCommandPalette.js`, `src/components/portal/PortalShell.tsx` |
| Saved table layouts | `convex/crm/tableLayouts.ts`, `src/lib/portal/tableLayout.ts`, `src/components/portal/PortalTableLayouts.tsx`, `src/components/portal/useLayoutCommands.ts` |
| Health of sign-in emails and AI answers | `convex/crm/health.ts`, `src/components/portal/settings/HealthPanel.tsx` (Settings, exact Admin only) |
| Portal chrome and stacking | `src/lib/portal/zIndex.ts` |

## Consented inbound enquiries

The public Contact form and Citius Concierge contact handoff enter one durable
`inboundQueryIntents` queue. Website submissions require affirmative contact
consent and use a stable browser idempotency key. The public surface reports success only after the
server-only gateway has committed the intent; a retry of the same key reuses that intent and does
not create another Sales alert.

The retired Sacred Bharat tracker retains a dormant planning-handoff backend, but Social Edition
001 does not call it: its completed-result action links to `/pilgrimage` without creating a lead. If
a future separately approved Sacred surface restores the handoff, its bounded context stores one
canonical trail slug or temple ID;
contact fields, dates, pax, source, and consent may cross the boundary, but AI output, Soul Score,
darshan history, wishlist contents, passport data, and hidden local state may not. Sales sees the
catalog-derived planning label. Conversion preserves `Sacred Bharat`, the consent timestamp, and
the inbound-intent link on the Query; confirmation carries the same attribution into the immutable
Confirmed Offer.

Sales, Sales Head, Admin, and Director roles can filter and open inbound leads. They can complete a
pending lead in exactly one of two ways:

- Convert it to a Query, retaining the inbound intent ID, source, consent timestamp, accountable
  staff member, and conversion time.
- Dismiss it with one bounded reason: Not qualified, Duplicate enquiry, or Unable to reach. The
  consent and provenance row remains available.

Both terminal commands are replay-safe for the same outcome and reject a conflicting outcome.
Legacy terminal rows keep an unknown outcome date rather than receiving an invented timestamp.
Website enquiries send the normal Sales bell/email notification and queue the retained
`info@citius.in` mailbox copy from the same durable workflow. Provider outcomes remain visible in
the notification delivery ledger without exposing customer contact data in aggregate status reads.
When the bell is disabled independently, an authorization-safe event origin keeps the email-only
delivery visible to its intended staff audience without manufacturing a bell notification.

## Query lifecycle

Sales creates and manages enquiries from All Sales Queries. The query lead stage for a lost enquiry is `Lost`, not `Closed`.

Sales-facing decisions use Sales Decision values:

- `Under Discussion`
- `Date/Destination Change Required`
- `Order Confirmed`
- `Order Lost`

Order Lost and lost reason are sales-only. Contracting users should not see or drive that sales-only lost flow through their contracting status dropdown.

Sales Decision and Contracting Progress are separate server commands. Contracting Progress accepts
only `Query Received`, `Proposal in progress`, or `Proposal sent`; it cannot confirm or lose an
order. Sales Decision derives the matching lead/contracting projections on the server and rejects
mixed or decision-incompatible fields before any write or notification. `Order Confirmed` and
`Order Lost` are terminal. A confirmed Query clears lost-reason fields, and a lost Query cannot have
a Confirmed Offer.

New travel dates or a new destination typed into the Query itself count as Date/Destination Change
Required once Contracting or Ticketing has begun: the contracting status has left Query Received, a
cost is saved or a proposal is linked. The status, the notices and the people told are those of the
Sales Decision. Before that, and on a confirmed or lost Query, no status changes and the people
assigned to the Query are told: Contracting SPOC, Ticketing SPOC unless ticketing is not required,
and Job Card creator. New dates or a new destination on a Job Card tell its Contracting, Ticketing
and Operations SPOCs. Whoever typed the change is not told, and saving the same values tells nobody.
All of these are bells in the app only, and so are these: a new head count on a priced query and a new
price on a sent proposal, the Head of Ticketing while a new or changed query has a blank scope, Operations
for new dates on a confirmed query, the SPOCs for new dates on Travel in Series and another Tour Manager
on the Job Card, everybody told of a confirmation that changed the dates, and a decided leave. Emails are
sent only where they were before, with two exceptions the owner asked for: a second invitation of the
same colleague to a proposal sends nothing, and a staff address corrected before the first invitation
gets the only one. `emailsStayTheSame.convex.integration.ts` holds who gets which.

Approx. margin stays empty until Order Confirmed and is entered manually by Sales. It must not be auto-calculated from budget or contracting costs.

Contracting owner labels in portal UI read Contracting SPOC. The database fields remain `contractingOwnerId` and `contractingOwnerName`.

## Replay-safe commands

Durable side-effect commands receive a UUID command ID. Convex stores the actor, operation, target,
and canonical payload digest in a receipt. Repeating the same command returns the original result;
reusing the command ID with a different target or payload is rejected. The current UUID-guarded
flows are proposal handoff to Sales, exact-revision Order Confirmed, and passenger export. Passenger import
batches use a source digest and stable batch IDs under their durable operation manifest.

## Query team assignment

Sales, Sales Head, and Sales Cement can do the initial Sales assignment when they have `manage:queries`. That initial form requires a Contracting SPOC and Ticketing Scope, and it cannot assign ticketing SPOCs or reassign existing teams.

Head/director assignment can assign or reassign contracting and ticketing:

- Contracting assignment: Admin, Directors, Director Cement, Contracting Head, Operations Head.
- Ticketing assignment: Admin, Directors, Director Cement, Contracting Head, Operations Head, Head of Ticketing.

Assignable contracting staff include `Contracting`, `Contracting Head`, and `Contracting Cement`. Assignable ticketing staff include `Ticketing` and `Head of Ticketing`. A Job Card assigned directly takes no one whose only role there is `Contracting Cement` or `Operations Cement`; `src/lib/portal/assigneeRoles.js` holds whom each form offers, and a test compares it with the server for every role and kind of query.

Assignments patch the query, mirror owner fields onto linked job cards, create assignment activity, notify assigned staff, and notify relevant heads. Query-intake handoffs also copy active Directors and Admin as Management. This is an intake audience, not a blanket CC for later or private workflows. Unless the ticketing scope is `Not required`, Head of Ticketing is included in head notifications, also while the scope is still blank; the notice then says that it is not set, and setting it later does not ask for a Ticketing SPOC a second time.

A new Contracting SPOC starts the query over at Query Received while the work is still in progress. A query that is With Sales, Order Confirmed or Order Lost keeps its status. A query that is confirmed or lost cannot be submitted to Contracting: the button is not shown, and the server refuses.

Email and bell delivery intentionally differ for query-team assignment:

- Email goes only to the selected Contracting and Ticketing SPOCs through direct staff targeting.
- Relevant heads can still receive oversight bell rows.
- When Sales submits a ticketing-scoped query without a Ticketing SPOC, Head of Ticketing also gets
  the actionable assignment email. Other head-role oversight rows use an explicit `emailTargets:
  { kind: "none" }` plan.

## Proposals and sales handoff

Contracting sends costing to Sales through Send to Sales. The query shows as With Sales, Sales receives an in-app notification, and Sales uses Sales Decision for confirm, revision, or lost. If the price of a proposal Sales has received changes, the Sales owner is told in the app only.

Send to Sales targets exactly one `{ proposalId, queryId, proposalRevision }` pair. It stores an
immutable handoff snapshot before the command receipt. Sales can confirm only the current revision
handed to that Query; editable browser prices and a newer unhanded Proposal revision are rejected.
A shared proposal is sent once for each linked query, with one Send to Sales per query that still
waits for the current revision. The server reads up to 400 linked queries for these Send actions. A
query that is confirmed or lost cannot be sent a proposal, and the refusal names it; the other
linked queries can still receive the new revision.

Sales Decision lists the proposals sent to Sales for that query from the server, not from the page's
proposal list. It scans the 400 newest proposal links for the query, so sharing a proposal with
other queries does not hide it; a proposal is listed only while it is Sent and its link matches the
current proposal revision.
The retired `proposals.markSent`, `proposals.markAccepted` and generic `queries.updateStatus`
capabilities are no longer exposed; a call to any of them fails as an unknown function.

Proposal cost price is per person and auto-calculated from land, airfare, and visa cost per pax. Contracting enters `visaCostPerPax`; manual CP entry is not part of the workflow. Tax supports 5%, 18%, or a custom rate.

Proposal Pricing Complete means ready for Proposal Handoff to Sales only. It does not authorize client delivery or Job Card creation; Sales must record Order Confirmed before Accounts can open a Job Card.

A proposal that is a query's Confirmed Offer, or that a Job Card was opened from, cannot be deleted. The code of a deleted proposal is never given to another one.

Proposal Doc is separate from the sales proposal handoff action. Query rows keep Reference Itinerary editable; Proposal Doc actions are view/download-only from the linked proposal. The `finalizedPdf` storage/API name remains only for compatibility.

## Job-card creation

Order Confirmed alerts Accounts plus the assigned contracting, operations, and ticketing teams. Any Accounts team member can create a job card for a confirmed query, and Accounts Head/Admin/Directors/Director Cement can manage the job-card creator allowlist.

The Accounts queue is every order Sales has confirmed that has no Job Card, newest Query first, in
the caller's Query scope. The server pages it (`crm/queries:listPage` with `needsJobCard`), so it
does not depend on which Queries are loaded. An order leaves the queue when its Job Card is opened.

The Confirmed Offer copies commercial amounts only from the exact immutable Proposal-Query handoff
and records the same confirmation clock as the Query. The Accounts modal loads focused Query detail,
locks the selected Proposal and commercial fields, and refuses Save while the offer is loading or
missing. It hydrates each selected Query once, so a late reactive update does not overwrite an
Accounts user's pax or date edits. Dashboard age for “needs Job Card creation” uses `confirmedAt`;
missing confirmation time stays unknown rather than falling back to a later `updatedAt`.

New Job Card numbers use `JC/MK/001/26-27`: the linked Assigned Sales Rep's
initials, a sequence padded to at least three digits, and the April–March financial
year calculated from creation time in `Asia/Kolkata`. The year rolls over automatically
on 1 April. The sequence continues across years and includes legacy numbers;
existing Job Cards retain their stored numbers. They do not use the Accounts creator
or approver.

After Accounts opens a job card, downstream teams are notified to start traveller master, ticketing, passport, visa, hotel/rooming, tour manager, and finance work.

![Query to Job Card authority flow](../diagrams/crm-query-to-job-card.svg)

The editable source is `diagrams/crm-query-to-job-card.mmd`; the Excalidraw, SVG, and PNG renders
are kept beside it.

## The Job Card page

A Job Card opens on its own page, `/portal/job-cards/[jobCardId]`, not in the drawer. It starts with **What needs doing** (blockers, then next actions) and **Readiness**, whose counts lead to the lists they count. The checklist, trip, team, documents, app pilot, field updates and passport views follow, each shown only to people the server lets read it. The head has one main button and the row's other actions under **More**.

## Job-card status and deletion

The next-status action continues to the end of the tour: In Operations, Ready for Departure, On Tour, Closed. Moving to Closed is confirmed first, because the app offers no step back.

Deleting a Job Card also deletes its post-tour report, feedback, customer app invites, parental consents and every other record linked to it. The confirmation names all of it, group by group (`jobCardDeleteMessage`), and a test fails when the deletion gets a step the confirmation does not name.

## Day plan

Operations write the trip's day plan on the Job Card (`convex/crm/dayPlans.ts`): days with a date and a title, and stops with a time, place, note, meeting point and map place. A Travel Batch can have its own plan, which replaces the trip's for that group.

A draft is seen only by Operations. Publishing makes the next version, and from the second version on it needs a line saying what changed. A published version never changes. Saving, publishing and discarding name the draft and the revision they read, so an old copy, also of a draft that was thrown away or published since, is refused instead of overwriting someone's work.

The installed Citius Connect reads one text (`planTextWithGroups` in `convex/lib/dayPlan.ts`). A tour manager of one group gets that group's plan. Anyone with several groups, or the whole trip, gets the trip's, and each stop a group's own plan changes says whose it is: `08:30 Not B02: Coaches leave. 09:30 B02: Coaches leave.` The name stands after the time because Connect splits a day at its times. A plan from before day plans is only text: the group is then named with "ask the office for it".

A group can go back to the trip's plan (`dayPlans:returnToTripPlan`). Its travellers and tour managers then read the trip's plan and every new version of it. The group's versions are kept, and its next own plan continues their numbers. It is refused while the trip has no published plan, while the group has a draft, and when the group's plan changed since it was read.

The editor also says how many people travel in each group and how many read each plan, without those who cancelled or dropped out. Above 2,000 travellers it gives no number.

The customer app, Citius Connect and the website's confirmed-trip page read the published plan (`convex/lib/publishedPlan.ts`). The text that installed apps read is written from the days on publishing (`dayPlanText`), one line per day. The proposal's itinerary summary stays what was sold.

## What travellers read from a Job Card

Besides the day plan, the customer app shows a traveller (`convex/lib/customerTripDetails.ts`):

- **Hotels** of the whole trip and of their own Travel Batch: dates, city, address, map place, phone and the note for travellers. Special Instructions stay with the office and the hotel.
- **Flights** the records say are theirs (`convex/lib/travellerFlights.ts`, the one rule for the app, the Traveller app tab and the PNR form):
  - First a flight their own seat names, and the flight of every booking they are on: a seat Assigned or Held on its PNR, or a ticket that is Pending Issue, Issued, Name Change Required or Reissue Required.
  - Two of those on one day are both shown when they connect: each leg lands where the next one leaves, and not after it leaves. A place or time that is not known yet ("TBA", "N / A", "XXX", "Later", anything that says confirm, await, pending or advise) connects nothing and proves nothing. Otherwise neither is shown, on any of their days, and staff are told why.
  - For days none of these flights has: their Travel Batch's flight, else the trip's. Two on one day, or a trip flight that seats others but not them, shows nothing rather than a guess. A trip with more than 200 flights gets no guesses; booked flights are still right, and staff read that the trip is too large to count.
  - A flight is not guessed for someone whose own ticket on it was cancelled or refunded, or whose seat was released, until a live ticket or seat gives it to them. Released is the status Available; a Blocked seat says nothing of who flies. Staff read them as having no flight, each with the reason. Somebody who already has a live ticket or seat on a PNR without a flight is not told to need a ticket: that PNR needs its flight. On a PNR without a flight a cancelled ticket says nothing.
  - Never a PNR, ticket number or fare.
- **Contacts** marked for travellers (`convex/crm/tripContacts.ts`), such as a local agent or an emergency number. Citius Connect shows a tour manager all of them.
- **Announcements from the office** (`convex/crm/officeAnnouncements.ts`), to the whole trip, a Travel Batch or travellers chosen by name. Only people of the trip who are still travelling can be chosen. Nobody else sees such a message, an organizer included, and the Sent list tells staff who got it. Sending names the number of people the sender confirmed and is refused if that number changed. Someone who dropped out is not a recipient. A sent announcement cannot be changed, and no phone buzzes. The trip must be open in the app.
- **A checklist** for each traveller (`convex/crm/travellerChecklists.ts`), described below.
- **A photo of the trip** on its card and at the top of its page, described below.
- **Destination information** from the library, once the Job Card names a published page, described below.

Only Operations write these. Contacts, a photo's point, and a trip's destination page with its note have no version: a change can name what it was made on (`seen`), and is then refused when someone else saved something else meanwhile.

### Trip photo

Operations choose one photo for the Job Card and, when a group goes elsewhere, one for its Travel Batch (`convex/crm/tripPhotos.ts`). Travellers see their Travel Batch's photo, else the Job Card's, else the photo of the published destination page, else one of the website's photos for the destination, else none. A tour manager with one group sees what that group sees in Citius Connect.

A photo is a JPG, PNG or WebP up to 4.5 MB, at least 750 wide and 1,000 tall. The upload (`tripPhotoActions:upload`) turns it upright, drops its camera data and location, makes it at most 2,600 on its longer side and saves it as WebP. Operations then move the point that stays in view when a phone crops it.

Anyone who has a photo's address can open it without signing in, at `/trip-photo/<random id>.webp`. The address cannot be guessed, but the photo must show a place, never a traveller. A new photo gets a new address; the old file is deleted at once, and copies kept by caches go within a day. A photo goes with its Job Card or destination page.

### Destination information

A library with one page per destination, reused by every trip there (`convex/crm/destinationGuides.ts`): a title, an introduction, a Visa part, sections and a photo. The sections are getting around, money, food, dress and customs, plugs and phone, useful words, emergency numbers and places on the map. Useful words and emergency numbers can be written as pairs; an emergency number must be one a phone can call, because the app puts a call button on it.

Staff write the pages under **Job Cards**, **Destination pages**. A draft saves by itself; when two people change the same part, the second one chooses which text stays. Travellers read the published text; a draft stays in the CRM. Saving and publishing name the revision they read, so an old copy is refused instead of overwriting someone's work. Publishing a change changes it for every trip that uses the page, and taking a page back hides it on all of them. A page that a Job Card uses cannot be removed.

A Job Card shows nothing until Operations choose its page. The CRM suggests one from the destination's words and never picks it by itself. The Job Card can add a note that only its own travellers see. `destinationGuides:tripsWithoutPage` lists the open Job Cards that start today or later and name no page. `destinationGuides:get` gives one page as it is written and as travellers read it, with the trips that use it.

#### The Visa part

Staff write what a traveller needs for the visa once, on the destination page: which passport it is for, the documents (one on each line), how long it takes, where to apply, and the day it was last checked with the embassy. Every word is theirs. The code adds only "Written by the Citius visa desk", the day, and "The embassy decides who gets a visa, and its rules can change." (`convex/lib/visaGuidance.ts`).

- **Who writes it:** whoever may edit destination pages. It saves, publishes and is taken back with the page.
- **Which passport:** a page with a Visa part is not published without it, because other passports have other rules. Publish leads to the field that is missing.
- **The day:** the page is not published without it either. It cannot be a day to come. Staff see who put it in; travellers never see a name. The day belongs to the words that were there when somebody put it in, and the server keeps those (`checkedWords`). When the words differ from them, the row, the field and the Publish question ask everybody whether the text was checked again, also after publishing, until somebody types in the day again, be it the same one. It stops nobody. Putting back the day of the published text brings back its check and its name.
- **After 90 days** the page asks staff to check again. Travellers keep reading the text with its old day.
- **Links** must start with `https://`. Other links are refused, and travellers can press an address only if it does. A link ends at a space, a Hindi full stop, or a comma before the next link.
- **Lines** in Where to apply stay as they are written.
- **Where travellers read it:** on the trip in the Travel Account until the trip is over, and in the app's destination page. Without a published Visa part there is no heading.
- **A trip through two countries** shows the Visa part of one only: the destination page chosen on its Job Card. Staff can write the other country's papers into that page or into the trip's note, which only the app shows.

The editor always sends the Visa part, `null` when it is empty. An editor from before this part sends none, and the server then keeps what is there. `destinationGuides:visaForTrip` gives Operations the page and the day that a trip's travellers read, or null.

### Traveller checklist

One list per Job Card, apart from the Job Card's own office checklist. It starts from passport, visa, tickets, insurance, briefing, packing and airport reporting, holds up to 12 items, and reaches travellers when it is published. Operations keep editing a draft, which nobody else sees.

- **Passport, visa and tickets** follow the traveller's record and cannot be ticked by anyone: done when the passport is `Received` (checked by staff or not), the visa `Approved` and the ticket `Issued`. A traveller who needs no visa has it as not needed.
- **Other Citius items**, such as insurance, are set by Operations as done, not needed or to do, for up to 500 travellers at a time.
- **Traveller items** are ticked in the app by the traveller, or by the guardian of a minor. Operations can correct them, and an item they set as not needed stays so. If an item becomes a Citius item, a traveller's earlier tick no longer counts.

`travellerChecklists:grid` lists travellers by item, a page at a time, and `travellerChecklists:progress` counts who is behind across a trip of up to 2,000 travellers. `travellerChecklists:order` lists everyone's id, group and number of items behind, most behind first, and `travellerChecklists:rows` gives the rows of up to 100 of them. A traveller is behind on an item that is still to do when its day has passed or it has no day; due today is not late yet (`isBehind` in `convex/lib/travellerChecklist.ts`). The page sends the day, and travellers never see the number. All four leave out travellers who cancelled or dropped out, and need access to the whole Job Card, not one group. Taking an item off the list hides its ticks; they are back if it returns. The server sends no reminders: the app sets them from the due dates.

## The Traveller app tab on a Job Card

People who may manage operations and have the whole Job Card, not one group, have a second tab on the Job Card, **Traveller app**, with everything travellers see of the trip in nine parts. The list says where each part stands and puts a dot on a part that needs someone: travellers without a flight, with bookings that clash, or behind on the checklist (`convex/crm/travellerAppParts.ts` returns counts, dates and states, never who).

**Travellers see this trip** in that list is the tour manager app pilot of the Job Card under another name: the same setting, the same people who may change it, and the same question before it stops. Off, the trip shows in nobody's app.

Each part shows the traveller's phone beside what is written, from the same data. A part that is written first and published after (day plan, checklist, destination page) shows either the draft or what travellers read now. Some parts can take the whole page. The addresses are in [the UX map](UX_MAP.md#stand-alone-portal-pages).

Customer app invites and post-tour feedback are parts of this tab. Everyone without the tab keeps them as sections of the Job Card.

## Inviting travellers to the app by email

Operations email the invite link to one traveller or many (`convex/customerTripInviteEmails.ts`), once the trip is open in the app. The preview says how many get it and who does not: no email, an address that cannot be right, already in the app, a minor, age not recorded, cancelled or dropped out. Sending names the confirmed number and is refused if it changed; at most 200 go at once. A repeated press sends once. Sending again ends the traveller's earlier unused link. Two travellers with one address each get their own email, but one account can hold only one of them on a trip.

Each traveller then shows sending, sent, failed with a reason, or using the app (`customerTripInvites:listForJobCard`). If the email service once gave no clear answer, the reason is that the email may have arrived, even when a later attempt was refused, paused or dropped.

Changing or removing a traveller's email on the traveller form ends their unused invite, so a link sent to a wrong address stops working. Send a new one. A change of capitals or spaces only, or a first email address, ends nothing.

**Taking a trip away.** Off until an Admin switches on **Take a customer's trip away** (`crm.customer_trip_access`); a trip that was taken away stays away when it is switched off. People who may invite travellers can take the trip away from anyone who opens it, and give it back, each time with a reason (`convex/customerTripAccess.ts`). It closes at the customer's next request, in the app and on the website, for every sign-in that is clearly theirs. An Account page that is already open keeps showing what it had until it is loaded again. Its address in the Account, the Arrival Pack, its invoices and its trip reminders close with it, also a reminder or an invite that already waits to be sent. Older, double and later grants open nothing, a new invite is refused, and Sales cannot open it again, until staff give it back on this list. When somebody else opened a traveller's invite, only that account is shut out and the traveller can be invited again. The reason shows on the list only, not in the Job Card's history.

Phone numbers are read, never guessed (`convex/lib/phoneNumber.ts`): a number typed or edited with its country code is saved as `+` and digits, any other stays as typed, and an imported number is saved the same way (`savedPhone` in `convex/lib/guestContacts.ts`). The preview notes whose number has no country code. While [phone messages](CUSTOMER_PHONE_MESSAGES.md) are on, a traveller who agreed gets the invite on their phone instead, and changing that number, on the form or with a passenger sheet, ends their unused invite. The server picks the channel from the number's country: WhatsApp for India and every country that mainly uses WhatsApp, RCS for the rest, nothing for a blocked or unknown country (`convex/lib/phoneCountries.ts`).

## Legacy lead-stage migration

`Closed` remains accepted by storage only during the widening window. Public writer validators
accept `Lost` and reject `Closed`; public reads normalize a legacy `Closed` row to `Lost`.
`convex/crm/closedLeadStageMigration.ts` provides a bounded dry run, an apply pass with a
server-owned registry cursor, an independent verifier, and a zero-residual status query. It touches
only the Query `leadStage` field, never Job Card statuses. See
`docs/migrations/query-lead-stage-closed-to-lost.md`; no target run is implied by source completion.

## Travel series and travel batches

The portal UI labels the query option as Travel in Series. Backend fields, table names, and spreadsheet columns still use travel batch terminology.

A job card can have multiple travel batches. A travel batch can scope travellers, flight groups, and tour manager assignment. Tour manager calling board rows must filter by the traveller's batch when a job card is split.

Whether a person was called stands on the person in Operations ("Welcome call"). `crm/callingBoard:forTourManagers`
still answers with the board of the page before it, and no screen of the portal asks for it any more.

Import behavior:

- A present Travel Batch column maps rows to that batch.
- An absent Travel Batch column preserves an existing traveller batch.
- A blank Travel Batch value, or "NA", preserves it too: staff take somebody out of a batch by hand.
- Modal unbatch sends `travelBatchId: ""`, not `undefined`.

## Traveller and passenger data

The traveller editor supports private guest cell numbers and email addresses,
manual thank-you email drafts, and separately recorded promotional permission.
The Job Card links to categorized post-tour comments and private photos that
all active staff can read. Assigned tour managers submit their own entries.
See [post-tour feedback and guest contacts](POST_TOUR_FEEDBACK.md).
Post-tour feedback lists every Job Card and opens one in the record drawer: the six-section
internal tour report, the travellers' answers and the team's earlier notes. **Latest feedback** opens
what came in last for any tour. Links with `?jobCardId=` or `?reportId=` open the same drawer. The
Feedback part of the Job Card's Traveller app tab leads there, as does the Post-tour feedback
section of the Job Card for people without that tab. Assigned Tour Managers and existing Operations owner/head equivalents
prepare it. Submitted reports are readable by CRM staff; drafts remain narrow.
Admin can archive/restore the structured report without changing legacy note or
traveller-feedback permissions. No new approval stage is added.


The table of people stands on a trip, and over all trips that have not ended under **People**.

A Tour Manager reached only through their assignment sees the travellers of their assigned Travel
Batches (the whole Job Card when the assignment has no batch) and no passport scans in the
portal. With another role that may edit, such as Operations or Ticketing, they save only in those
groups: see "Writing with a one-group grant" in [roles and access](PORTAL_ROLES_AND_ACCESS.md). Their headcounts and announcements from the tour manager app appear read-only in the Job
Card's **Field updates** panel for Operations. See [the field API](CITIUS_CONNECT_FIELD_API.md).

A traveller can be recorded as a Minor and linked to up to two Guardians: adult travellers on the
same Job Card. Operations set the age group and guardians in the person's panel, or for every child of a trip under **Children**. Names are shown only of travellers
the reader can already see. See [ADR 0018](adr/0018-link-minors-to-a-guardian-traveller.md).

On a minor, Operations also set or clear **Parental consent received** in the same editor section,
with the same permission as editing the traveller, and an optional note of up to 500 characters.
The server records who set it and when, keeps that stamp on later saves, clears the mark when the
traveller stops being a minor, and writes each set or clear to the activity log without the note.
A child without a guardian on the trip or without consent is a need of the trip.

Traveller master includes gender (`Male` or `Female`) and passport expiry. Passport expiry display should use the same resolved date as exports, with critical/warning countdowns when expiry blocks or nears blocking travel relative to job start.

What each departing group still needs and by when, the to-do list across trips, and rooms that fill
themselves are described in [Operations](OPERATIONS_TRIP_STEPS.md).

Linked-entity selects in portal forms should autofill dependent fields such as job card, traveller, PNR, query, visa, and related records.

## Spreadsheet imports and exports

Spreadsheet flows run through parser -> portal row mapper -> Convex validators -> import processor. Total row count is not capped. Passenger commit work is batched internally, but the user-facing upload can cover the whole workbook.

The client sends passenger preview and commit work in 50-row requests. The Convex operation record
tracks completed batches, created/updated/failed rows, retryable versus terminal errors, remaining
work, and room summaries. The browser source digest is only an operation reattachment hint. Before
row writes, Convex computes the prepared-content batch identity and claims the declared operation
position; a different payload cannot reuse that position. Each prepared row commits through its own
transaction, so a later Visa, Passport, PNR, Vendor, Ticket, or metric-scheduling failure rolls the
whole row back. A partial operation remains visible until all retryable work completes.

Passenger import/export supports:

- Travel Batch
- gender
- passport expiry
- per-job-card room summary on preview/commit

Traveller master, rooming, passport, visa, and ticketing templates include Travel Batch and gender where relevant.

Exported dates print as `DD-MMM-YYYY`. How the passport and visa sheets decide `PP Valid for Travel
Yes /No` is in [`SPREADSHEET_OPERATIONS.md`](SPREADSHEET_OPERATIONS.md#dates-and-passport-validity-on-the-sheets).

A row that has no passport number and is not recognised by its import key or full name updates the
one guest on the Job Card whose surname and given names agree with the row's, in either order and
ignoring case and spaces. An import key made of the name alone counts as the name, not as a key.

A row that may mean the wrong guest is not uploaded. It changes nobody and adds nobody, and the import
window lists it with the reason, before the upload and after it. There are two such rows:

- **Its name fits two or more guests**, and neither its passport number nor its import key belongs to
  one. The full name counts, and so do the surname and given names in either order. Give the row the
  passport number saved for the right guest and import again, or change the guest on the Job Card.
- **It has a passport number that no guest has, and the guest it fits has their own saved number on
  another row of the sheet**, and neither birth date nor phone shows that they are two people. Add the person to the Job Card with that number and import again.

A new passport number typed for the one guest who has the name still updates that guest. Two rows with
one name are two people: see
[which guest a row changes](SPREADSHEET_OPERATIONS.md#which-guest-a-row-changes).

A row with no passport details leaves the stored ones, their check and the passport status alone. The
same goes for everything else a sheet leaves out or blank: see
[saved values and the sheet's](SPREADSHEET_OPERATIONS.md#saved-values-and-the-sheets).

A staff check marks a traveller's passport verified or in need of a correction
([ADR 0022](adr/0022-passport-details-from-the-scan-and-a-staff-check.md)). It goes back to pending
when a new scan is uploaded, the scan is deleted, a sheet brings another passport number, or the
traveller's surname, given names or full name changes, whether by an edit, a sheet or a name applied
from a Drive scan. A sheet or a save that repeats what is stored leaves it as it is.

A sheet never silently loses saved passport details. Those that the last upload did not write, or that
somebody changed or checked since, stay as they are, the number included, until the person uploading
takes the sheet's. For the others:

- **Another passport number** is a new passport. Its details replace the saved ones.
- **The same number, or none, for a verified passport** changes nothing. The row says which fields
  differ.
- **The same number, or none, for a passport nobody verified** changes the fields the row carries and
  keeps every other one. The row says which fields change.

A row that also changes the guest's surname, given names or full name ends a verified check, whatever
it does to the details. The row says that staff must check the passport again.

The import window lists these rows under **Saved passport details** before the upload, and the
reconciliation report repeats them after it. They name fields, never values. Details that stay are
listed under **Different from what is saved** with the last four characters of both numbers. Typing only some fields
beside a new scan also keeps the others, unless the typed number is another one.

Any passenger-family sheet may carry Parent/Guardian name and contact columns (a second pair such
as Parent 2 / Guardian 2, or one cell naming two people joined by "&", "and" or "/") plus Minor or
Age columns. Minor status comes from Minor, then Age, then Date of Birth on the trip start date.
After the final batch commits, each named guardian is matched on its own against the Job Card
roster (narrowed by phone or email when given). Matches are linked; anything other than exactly
one eligible adult is listed as a warning in the reconciliation report, never guessed. The
traveller master export adds Minor, Parent/Guardian, Parent/Guardian 2 and Parental consent
columns that import reads back. On import, Parental consent "Yes" records the mark on a minor
(by the importing staff member, unless already recorded), "No" clears it, and a blank cell or a
sheet without the column leaves it; "Yes" on a row that is not a known minor is ignored and noted
on that row of the reconciliation report.

Room type labels are canonicalized as Single, Twin, Double, Triple, Child with Bed, and Family Room. Legacy `SGL`, `DBL`, and `TPL` values map into the canonical labels.

Flight import/export uses a flight itinerary workbook grouped by job card and optional Travel Batch. `commitFlightImport` upserts flight groups and segments using import keys so repeated imports update existing rows instead of blindly duplicating them. A flight that stands twice in one group of the sheet (the same number, day and places) is taken once: its first row counts, the second fills what that leaves empty, and the preview names the row and every word that differs.

A PNR can name the flight it books (`pnrs.flightGroupId`): one of its Job Card's imported itineraries, chosen in the PNR form and optional (`convex/crm/bookingFlights.ts`). Choosing fills Airline and Route only where they are empty or were filled by an earlier choice. Another Job Card clears the flight. A saved flight that cannot be chosen any more stays selected and named. The ticket and seat forms show the flight of the chosen PNR and do not change it. A ticket moved to another PNR leaves the traveller's seat where it is; the form then names every seat still on the old PNR and links to them. Everyone on the booking sees this flight in their app: see "What travellers read from a Job Card".

A PNR's issued seats go up and down with its Issued tickets, also when a ticket or its traveller is deleted. A traveller's ticket status comes from the tickets they hold (`convex/crm/ticketStatusPolicy.ts`): one that needs a reissue, a name change or issuing comes first, then an issued one, then one that is refunded or cancelled. With no ticket it is Pending Issue. A traveller status stored before this rule stays as stored until that traveller's next ticket change; PNR seat counts stored wrong before it are repaired by the guarded recount in [`docs/migrations/pnr-issued-seat-recount.md`](migrations/pnr-issued-seat-recount.md).

A sheet imported again can change a flight that a booking has. When it changes a stop, the day, a time, the airline, the flight number or the Travel Batch, or when the app of anyone with a booked flight would show something else, the preview lists each such flight, now and after, with how many travellers with a booking have it, and Ticketing ticks a box before uploading (`convex/crm/bookedFlightChanges.ts`). It also names each flight that leaves or enters the app of someone with a booking, or changes its day or place there, for how many, and which flight of that day it gives way to. A flight that reads the same before and after is not listed. The upload carries what the person saw, and the server refuses it when the list has changed since, also because a booking was made meanwhile. Only spacing, capitals and the way a clock time is written ("0240" for "02:40") ask nothing; "BOM" for "Mumbai (BOM)" does, because travellers read it. When a trip is too large to compare, every changed flight is asked about, without a number.

Every list's exports stand in its More menu. The Passport list's also holds the insurance and the
passport exceptions sheets, each for exactly the staff the server lets make it.

Passenger-family exports run as durable operations. The UI shows running, completed, failed, or
expired state and requests the private download only after the operation is complete.

Before the start, the export dialog counts the chosen Job Card's passports: verified, not checked, in
need of a correction, missing, and expired or too close to travel. **Verified passports only** is on by
default: guests who are not verified stay in the sheet with blank passport cells. With it off, the
dialog says that unverified passport details will be included, unless the counts show that there are
none. The finished file says which choice it was made with.

The maintained operation-state, retry, permission, download, expiry, and cleanup reference is
[`SPREADSHEET_OPERATIONS.md`](SPREADSHEET_OPERATIONS.md). It includes separate editable import and
export diagrams and the safe next action for every visible state.

The cross-surface user-visible state, action, accessibility, mobile, privacy, and evidence matrix is
maintained in [`PORTAL_OPERATION_STATUS_UX.md`](PORTAL_OPERATION_STATUS_UX.md). It keeps current
source-observed behavior separate from authenticated browser cells that have not yet been proven.

## Dashboard

Portal dashboard summary data comes from `convex/crm/dashboard.ts` `getPortalSummary`. The queues, departures and trend on each home come from the `getHome*` reads beside it. `docs/ROLE_DASHBOARD.md` owns the order for each persona.

## Lists

The staff lists share one head, `PortalListToolbar`: the title with how much of the list is loaded, the main action, then one row with search, **Filters** (the period among them), from a tablet up a chip per active filter, **Clear filters** and **Columns**. The browser remembers the chosen columns. The head stays in view from 1024px. An amount is called a total only when the server counted it; otherwise it reads "loaded so far". With one Job Card chosen, Traveller Master, the rooming list and Passport documents read all its travellers by themselves, up to 2,000: the amount says "still loading" until everybody is there, and over 2,000 it says that there are more.

Saved views live in the sidebar, the phone menu and the command palette. **Save view** is in the sidebar while filters or a search are on, also before the first view exists, and **Save current view** is always in the palette.

**Columns** also moves a column earlier or later and keeps **saved layouts**: the columns, their order and the sorting of that list under a name, up to 20 for each person and list. The name of the record stays first and the buttons of a row stay last. Someone with `manage:staff` can save a layout for a role, and everyone with that role can use it. A layout holds the names of columns and never a filter or a value, and the page passes over a column the reader does not have, so it shows nobody more. When none of its columns is on the list any more it changes nothing, says so and can be deleted. The search window lists the layouts of the table behind it.

In a list whose [records have a kind](#the-record-drawer), a row opens its record in the drawer. A Job Card and a Destination page open on a page of their own. A row that needs someone has a mark that says why. A phone shows cards instead of rows.

A row says less than its record. Travel dates, destinations and staff names in the Queries, Contracting
and Proposals lists are shortened by `src/lib/portal/shortText.ts`: "20 – 25 Feb" (with the year once the
trip is over or more than eleven months away), "Kochi +2", "Ananya B.". One or two places stay as written ("Kochi, Kerala"). An
Indian state is left out of the count only when it closes a list ("Kochi, Munnar & Kumarakom, Kerala"). A client name takes a second line when one is too short. `ShortText` keeps the whole value
on hover and for a screen reader; the record drawer shows it to everyone. Sorting, search and exports use
the whole value. A proposal's itinerary is in its record and behind **Columns**.

The primary action for the current workflow remains visible. Secondary actions use an anchored
**More** dropdown, not a modal. Query rows keep Sales Decision or the relevant workflow action
visible; Edit query, Reference Itinerary, Assign teams, and Delete live under More. Ticketing and
Flights keep their create action visible and place secondary import/export actions under the toolbar
More menu. The other sheets of a trip are on its page in [Operations](#operations), under **Sheets**. An open approval keeps Approve visible,
on the Approvals page and on the home; Request Details and Reject live under More.

Shared data tables show 25 loaded rows per page. Selection can span pages; the visible select-all
control applies only to the current page. Replacing rows after filters or search returns to page 1,
while appending another server cursor page preserves the current page, unless the sort moves rows that
were already on screen; then the list starts again at page 1. One control pages the list. On the last
page, **Next** loads the next authorized records and opens them; when that page is part full, or the
list is sorted, the same button reads **Load more records**. While more records exist, the row count
says it covers only the loaded ones. A list that has no row yet keeps reading by itself, with its loading
look, until it has one or has reached its end, so "nothing to show" is always true of the whole list.

Queries, Proposals, and Job Cards also record a privacy-safe navigation snapshot. The release gate
checks cold and warm route-ready time, first content time, payload bytes, resource transfer bytes,
logical subscriptions, and duplicate subscriptions. See
[`STAFF_WORKSPACE_PERFORMANCE.md`](STAFF_WORKSPACE_PERFORMANCE.md) for the budgets and evidence
command.

Date ranges are stored as ISO values and displayed as DD/MM/YYYY. The short travel dates of [a list](#lists) are the exception. Inverted From/To ranges must error and skip filtering; they should not silently swap.

The Pipeline page is available when the user can manage queries or view contracting.
It is the board view of Sales Queries: the title row, search, filters and stage bar are the same, and
switching between List, Board and Calendar keeps them. Column headings show the server's totals, and a
column says how many of them are loaded. Columns, or the whole board, can be folded away; the browser
remembers it. A phone shows one stage at a time.

A card is closed until someone opens it. Closed, it shows the client, destination, dates and pax in short,
the owner's initials, the days in the stage and the warning mark. Its **Details** button opens it in place
with the query code, every fact in full and **Move to**. **Show details** beside **Fold board** opens or
closes all cards and is remembered in the browser. A card opened or closed by hand stays that way, also when
it moves, until **Show details** is used again or the page is left.

Someone who may move a card does it by dragging or from the **Move to** menu of an open card. On the Sales board, Confirmation and Lost cannot be reached or left that way, and a Query waiting for a date or destination change does not move: those come from Sales Decision (`convex/crm/salesPipelinePolicy.ts`). The Contracting board has its own steps. `pipelineMoveRefusal` says why a move is refused.

List and Calendar are one page, so the switch between them only changes the address. The Board is a page of its own, and the switch opens it, or leaves it, as an ordinary link (`QueryViewSwitch.tsx`).

The Calendar shows Queries by travel dates (`queries:travelCalendar`) and says how many have none. A stage bar never writes 0 for a total the server could not give, and shows no totals while another filter is on.

The Job Cards list gives each fact one line: destination, dates and owners by the shared short texts
(`src/lib/portal/shortText.ts`), with the whole text on hover, for a screen reader and on the Job Card's
page. Days to go show only from 30 days before the start. A finished cleanup line can be closed and stays closed in that
browser; one that is running, stalled or failed cannot.

A line of the flight schedule (Flights & PNR) names the group and its client. **Show codes and routes** adds
the Job Card code and the group's own route, and the browser remembers it. The search finds a code either way.

## The record drawer

A record from a list opens beside it: from 1024px over the right part of the list, which stays usable, and below that as a sheet. The address is `?open=<kind>&id=<id>` on the list's page, so it can be shared, and Back closes it. **Previous** and **Next** follow the order on screen.

`RECORD_KINDS` in `src/lib/portal/recordLink.ts` names the kinds. The shared pages show approval, expense, hotel, invoice, leave, passport, PNR, proposal, query, rooming, seat, ticket, tour manager, traveller and visa. Four pages load a list of their own and show one kind each: trip, external tour manager, inbound lead and tour feedback. Any other `?open=` value opens a form.

- The head has the way back, the record's state, one main button and the rest under **More**. The actions are the row's own. Facts come from the list's columns, only those the person may see.
- A field or section is edited in place, through the same checks and command as the form. A failed save keeps what was typed.
- Closing, stepping to another record or leaving the page asks first when something is not saved.
- A record that is gone, or closed to this person, says so in the drawer.

To add a kind, give it an entry in `RECORD_KINDS`, `recordNames.ts`, `recordKinds.tsx` and `recordPreviews.ts`.

## Operations

One area at `/portal/operations`: **To do**, **Trips** and **Calendar** are three views of the same trips.
People, Hotels and Tour managers are pages beside them. Every sentence, mark, count and due day comes from
`src/lib/portal/tripNeeds.ts`, which puts the steps of `crm/tripSteps:listTrips` into words. Never work one
out in a view. The server side is in [Operations trip steps](OPERATIONS_TRIP_STEPS.md) and
[Trip passports](TRIP_PASSPORTS.md).

- The layout holds the trips, so changing the view or the page reads nothing again. The first visit opens To
  do, later ones the last view chosen, kept on that computer. "My trips" are those whose Operations owner is
  that person.
- To do has one line for each trip, those that need somebody first, and beside it what to do for one of them
  today, in order, and what can wait. The order is `TRIP_CASES` in `tripNeeds.ts`; the sentence and the button
  of each case are in `src/lib/portal/tripToDo.ts`. The trip on show is `?trip=<trip>`. A phone shows the trips
  first and then one of them.
- A wrong day on a passport is put right alone: `?thing=expiry.<trip>.wrong.<person>` has the issue date, the
  expiry date and one button. `crm/passportCheckActions:savePassportDates` takes them from whoever may decide the
  passport check. It never marks a passport as checked or to correct; a verified one waits to be compared again. It is
  for wrong days only. An old link to it for somebody whose dates are not wrong leads to the person.
- A passport that ends is finished on the person. `crm/passportCheck:getPassportChoices` says what the reader may do, by
  the rules of the saves themselves. **Visa desk checked** is for a passport that outlasts the trip and ends less than six
  months after it: who noted it and on which day stands on the person, and the passport leaves To do, the steps and the
  counts. It says nothing of the visa or the passport check. A change of number, issue date or expiry date ends it, and
  so the guard `passport-details` keeps every such write in `crm/passportDetailsWrite.ts`. When the trip moves past the
  passport's end, it is on the list again. Reminders and the sheets Citius sends out do not read it.
- **Type the new passport** (`?thing=expiry.<trip>.new.<person>`) saves number, issue date and expiry date together, for a
  passport that has ended or ends soon. The place of issue, the doubts of the old scan and the link to the old file in
  Drive go with the old passport; what belongs to the person stays. The old picture stays until a new one is added, and
  the check waits again.
- A thing opens in the side panel, wider where it has a picture or a table, and as a sheet on a phone. Its
  address is `?thing=<kind>.<trip>.<id>`. Back closes one
  panel, X closes all. Only yes or no questions stand in the middle.
- Leaving typed text asks "Leave without saving what you typed?". After a passport is settled or compared the
  next one of the trip opens.
- Each departing group of a trip in series is a line of its own, because it has its own dates.
- People without the right to change travellers see no To do, no hotels, no passport words or pictures and no
  fields: `TripReader` in `tripNeeds.ts` and `LOOKING` in `ThingPanel.tsx`. The server refuses the rest.
- With Google Drive not connected, every page says so to who adds passports. With automatic reading switched
  off, only the place to drop passports says that details are typed by hand. Everything by hand goes on.
- Undo stands on a room move and on "Not travelling". A whole automatic change of rooms is taken back after a
  question.
- A sheet is read and made on the trip, under **Sheets**. `panels/SheetReader.tsx` is the one place that knows
  the reader.
- Old addresses (`/portal/travellers`, `passport`, `visa`, `hotels`, `tour-managers`, `external-tour-managers`),
  in bookmarks, bells and emails, open the same record or page here (`OldOperationsAddress.tsx`).

### Comparing a passport

Whether a passport came in and whether a person compared it are two things: Missing, Not compared, Compared or
To correct. The server decides who may open one.

- **Compare** shows the picture beside the fields from 1024px and above them on a smaller screen, and goes on
  to the next passport of the trip after each one.
- A field that was read with a doubt says why under it. Place of birth and place of issue always ask to be
  compared with the picture, because nothing else on the passport confirms them.
- A date is typed as DD/MM/YYYY and repeated with the month as a word. It needs all four digits of its year.
- **It matches** needs every field but the place of birth. **Needs a correction** needs a reason and may leave
  fields empty. An expired passport says so and can still match. A birth or issue date after today in India is
  refused either way.
- Control or Command with Enter says that it matches. Enter alone in a field does nothing.
- A decision counts only for the details and the name on screen. When either changed meanwhile, the panel says
  which, what was typed stays, and **Open it again** shows it beside the new details.
- Each opening writes an access record and counts on the passport download limit, so a passport opens on a
  press only. That limit is 30 a minute, and comparing takes two for each passport.
- With no picture, that side says why and takes an upload. The upload is read at once and fills in blank
  fields only.

**Trip passports** ([ADR 0023](adr/0023-a-trips-passports-by-themselves.md), off until an Admin switches on `files.trip_passports`) need no window for a clear passport. Every Job Card has a Google Drive folder of its own. Passports dropped on the trip or put into that folder are read by themselves: a clear one completes or creates its traveller, Not checked, and the rest wait with a reason in plain words. One bell tells the person who dropped them, and the trip's Operations owner, when a drop is finished. What the screens call is in [`TRIP_PASSPORTS.md`](TRIP_PASSPORTS.md).

## Forms

Use `PortalForm` in place of `<form>`. On save it checks every field, writes under each what it needs, says how many need attention and moves to the first. A message goes when its field is right. The browser's own message bubbles never show. Rules that a field cannot state itself go in `problems`, by field name. Where a form cannot go, `useFormChecks` does the same.

`PortalForm` also asks what the fields do while the form saves (`saving`). Normally they wait, through the one shared part `SavingFields`, so nobody types what that save does not take; after a refused save the words and the focus are back. A form may hold only a part of itself with `SavingFields` (`"heldInside"`), or keep what is typed meanwhile as still to be saved (`"typingGoesOn"`), as the trip's note does. A plain `<fieldset disabled>` does not stop our tick boxes, choices, switches and lists, so a test fails on one, and on a form that does neither.

A form of the shared pages closes when its page is left, because Next keeps that page and shows it again later. Only a link that names the form, Forward or a reload opens it again. A form that is still saving stays until the save ends: it closes when the save lands, and is there with its text, files and message when it fails. An import that is running holds its page.

Everything that is not a record itself (a form, an import or export, a check, the last look before something is sent) opens in the same side panel through `PortalPanel` and `PanelHead` (`src/components/portal/PortalPanel.tsx`), `wide` where a picture or a table needs the room. Opened from a record, it lies over that record and its first line has the way back; the record stays as it was. The only centred box is the yes or no question of `usePortalConfirm`. Quick search and the full-screen file preview keep their own frame. `onePanel.test.ts` fails on any other window. Escape, a click outside and the browser's Back close the panel and leave the page; they ask first when something was changed, and do nothing while a save runs. A form that a link opened together with its page (`?open=jobCard`) goes with the page on Back, to where the link was. A passport scan upload is the exception: its Close button works while it uploads, and the result comes as a notice.

A form with unsaved work asks "Discard changes?" before it closes and before a link, Back, the command palette or a reload takes it away (`useUnsavedChangesGuard`). A part of a page with its own address, such as a part of the Traveller app, sets `LeaveScope`.

## Notifications

Bell notifications and email notifications are separate. Every workflow calls
`publishWorkflowNotification` with explicit `bellTargets` and `emailTargets`. Bell rows target exact
roles, staff IDs, or auth users; a role email target resolves both the staff member's portal roles
and additive **Additional email alert roles**, then expands base department roles to their head role.
An explicit `{ kind: "none" }` email target suppresses email without removing bell delivery.

CRM email queues each recipient durably with the workflow transaction. A private worker queue
owns bounded claims, retries, fixed rendered content and provider receipts. Its completion and
the privacy-safe ledger update commit together. A provider-accepted message remains deduplicated
after the provider's 24-hour key window. Uncertain outcomes stop before that window expires.

The ledger retains monotonic `queued`, `sending`, `retrying`, `sent`, `skipped` and `exhausted`
states for compatibility. In the UI, `sent` is labelled **accepted**. It means the provider
returned a receipt, not delivery to the recipient's mail server or a human read. Delivery
summaries retain the separate `view:emailDeliveryStatus` permission and expose counts plus
permitted links without recipient addresses or provider response bodies.

Every allowed staff member can open their own Notifications page. Administrative activity logs
and email diagnostics remain separately permissioned. Unread state changes only when a user
activates a notification or presses **Clear all**. Opening the bell or changing Unread/All does not mark rows read.
Date filters carried from another workspace do not hide unread notifications.

**Clear all** stands beside the Unread/All filter in the bell and on the Notifications page while something
is unread. It reads every notice that person can see, for that person only: the notices stay under All, and
nobody else's inbox changes. The newest are read at once and a longer history in the background. Notices
that arrive after the press stay unread. It does not change the sidebar's new activity dots.

On the Notifications page, notices with the same title that stand next to each other on one day fold into
one row with their count. The row opens in place and reads nothing. Each notice in it opens its own
record and is read by itself, and the row is unread while one of them is. The Unread count is always
notices, not rows. The bell's small list does not fold.

The email log stands above the notices behind one row, **Notification email delivery**, for people with
`view:emailDeliveryStatus`. The closed row says how many emails need attention or are being retried, or that
no recent email needs attention once all of them are counted, and the warning that the counts are too low stays in view.

Every notice opens the record it names. `convex/crm/notificationPaths.ts` is the one table of
destinations for the bell, the homes and the emails; a notice can only be written about a kind that is
in it. A person without the record's page gets the notice without an arrow, and an email whose reader
has no page for the record leads to Notifications. A decided approval opens the expense it was for, through
`/portal/expenses/approval/<id>`. `notificationDestinations.test.ts` walks every notice against every role.

Notification deep links use `?open=` and `?id=`. Entity-detail loaders remain in
`convex/crm/notificationEmailDetails.ts`; the delivery worker checks the recipient's current
record visibility and limits portable email context through `notificationEmailSummaryDetails`.
Private reasons, passport fragments, documents and internal commercial notes remain in the portal.

Ticket-attention alerts and workflow reminders select the exact assigned SPOCs and relevant heads. Unassigned work reaches the relevant heads. `notificationWorkAudience.ts` owns this audience and its dispatch-time responsibility check. Additional email-alert roles and generic role expansion do not apply to these paths. Reminder settings retain enabled state and detection thresholds but cannot broaden the audience. Leave approval and routing remain unchanged.

The [director review](reviews/notification-email-review/README.md) records the changed audiences,
exact work audiences, source evidence, sample screen examples and confirmed decisions D01 to D03.
Leave approval and deployment authority stay unchanged.

## Leave

Leave approvals are two-stage:

1. The designated leave head approver approves first.
2. HR/final authority approves second.

On the Leave page a request stands once. While it waits for the person who looks, it is in **Waiting for approval**; every other request is in the table. Both give the same actions to the same people: the next approval is a button, and later stages, Edit, Reject and Delete are under More. Stage and dates are short words, with the whole text on hover, for a screen reader and, for the stage, on a touch screen. The table's **End date** column, off at first, gives the whole date. **My leave balances** is a closed row for a person with requests to approve and open for everybody else.

The named head approver and final authority can decide whatever their role. When a person has no head approver, the Directors and Admins, who take the first step then, are told about the request.

An approval covers the days it was given for. A pending request that is moved to other days, made longer or changed to another type after an approval goes back to the head approver; fewer of the same days keep the approval. A day that a person already asked for, or already has off, cannot be asked for again until the first request is rejected or deleted.

One approval must never complete both stages. HR does not approve the head stage unless HR is the assigned head approver or an Admin/Director override is being used.

Leave head approver defaults come from staff profile or leave matrix data, with a manual staff override still available. The Settings allowlist hides Sync leave approvers from matrix, but the matrix-backed column and manual override remain part of the model.

The leave balance follows the approved leave. Deleting an approved leave returns its days to the fiscal year and leave type they were taken from, and changing its dates or type moves them. A change that needs more days, or another year or type, is refused when that balance is too small; the days the leave already has count towards it. What is left is the opening and accrued days less the used ones; the carried forward and encashable figures say what may become of the opening days at the end of the year and are not counted again. A fiscal year that has lapsed stays at 0 available.

Unused Casual/Sick leave lapses automatically on 31 March IST through `convex/crons.ts` -> `convex/crm/leaveLapse.ts`. The operation pages a fixed active-staff cutoff and reports queued/running/completed/failed state with processed/lapsed counts. An authorized manual start must supply the explicit consecutive fiscal year (for example, `2025-2026`); it never falls back to a historical year. Replays and overlapping automatic/manual starts reuse the current fiscal-year run.

## Expenses and files

Every staff user with a portal role can view and create expenses. Tour Managers can manage their own expenses. Finance can approve expenses. Nobody decides on an expense they may not see: every Finance decision, from Expenses or from Approvals, passes `assertMayDecideExpense`. A create may carry an optional `clientRef`; a retried create from the same author with the same reference returns the first expense instead of a duplicate.

Expense files use Convex storage and authenticated same-origin portal file routes. The same pattern applies to query/proposal files and Proposal Docs. Browser-visible Convex storage URLs should not be exposed for portal documents. The phone app can also send a receipt in parts; see [Receipts in parts](CITIUS_CONNECT_FIELD_API.md#receipts-in-parts).

An expense amount is shown in the currency stored on the expense, everywhere it appears: lists, the form total, approvals, notification text and emails. A missing currency means INR. An approval stores only the amount, so its currency is read from the linked expense. Finance totals keep one total per currency (`INR 40,000 + USD 500`) and never convert. A Job Card's profit is its revenue less its approved INR expenses, marked "before USD" where another currency was spent, and it has no margin.

Rejecting an expense needs a short reason, from the manager, from Finance and on the Approvals page. The reason is kept on the expense as `rejectionReason`, shown to the person who claimed it and to those who may approve or review that expense, and included in the claimant's notification. Anyone else who sees the expense sees that it was rejected, not why. It is cleared when the expense is edited or submitted again.

An expense that is rejected, or that Finance sends back with Request Details, is the claimant's again. Any edit, the notes and the date included, makes it ready to submit, and the claimant can also submit a rejected expense as it is. Either way it goes through the manager and Finance from the start. An approved or reimbursed expense cannot be submitted again.

Every decision of Finance on an expense, from Expenses or from Approvals, is written by `convex/crm/expenseDecision.ts`. Whoever may decide an expense for Finance can also open it once it is approved and press **Mark as paid back**; **Not paid back yet**, in the menu, takes that back after a mistake. It is stored as `reimbursementStatus: "Reimbursed"` and shown as "Paid back", with who and when on the open expense, also to the person who claimed it. Each press is a line in the history. No money moves and nobody is sent a message. In everything else a paid back expense is an approved one.

The form and the server check an expense by the same rules, in `convex/lib/expenseForm.ts`: a date, a category, who paid, and an amount above zero with no part below zero. An edit checks only what it changes, so an older expense of 0 can still get a note, but it cannot be submitted before it has an amount.

Expense form labels should use Category with the `Select category...` placeholder. Do not reintroduce Expense Head terminology in portal forms.

## Recovery

**Recovery** (`/portal/recovery`) lists work that stopped before it was done: imports, exports, Job Card clean-up, email, reminders and passport clean-up. There is one choice of kind and one list, with names on the left and the chosen one explained on the right; on a phone it opens under its row. It reads what each workflow already records (`convex/crm/recovery.ts`, failed email in `convex/crm/emailRetry.ts`) and offers only the retry that workflow has. A role sees a kind only when its own pages already open that work, and a test proves it for every role. Admin and Directors also read about a failed email to one named person; only that person may send it again (`recoveryOnePerson.convex.integration.ts` holds every role). An import, an export or a Job Card clean-up shows only to who started it. When that person's staff record is deleted, Admin and Directors see it too, with what helps in place of a button; work of a colleague who is still on the staff list, active or switched off, shows to nobody else (`recovery.convex.integration.ts` holds every role against every kind of starter). The list never says that nothing is stuck before the server answered.

## Portal chrome

Portal z-index values are centralized in `src/lib/portal/zIndex.ts`.

[`STAFF_WORKSPACE_DESIGN.md`](STAFF_WORKSPACE_DESIGN.md) describes the sidebar, the phone's bottom
bar and menu sheet, and Due soon. The account control at the foot of the sidebar and of the phone
menu shows the signed-in Google profile image and falls back to the user icon. Finance, Ticketing, dashboard, and other metric
cards use fluid grids rather than fixed-width legacy cards, and entity forms share the sectioned
hierarchy introduced by the Sales Query form.

Current ordering principles:

- Sticky list toolbars stay below the panel edge, the phone header and the bottom bar.
- The record drawer covers the phone header and bottom bar.
- The notifications popover, menus and tooltips sit above the drawer.
- The command palette sits above those and below the phone menu sheet, so the sheet closes before it opens.
- The side panel for forms sits above the menu sheet. Toasts sit above modals so validation feedback stays visible, and clear the bottom bar on phones.
- Confirm dialogs stay above toasts.

The command palette's window and text box open inside the press, also before its results have loaded; what is typed meanwhile is kept, and Enter pressed early runs the first result once it is there. Its result list scrolls and skips open/close animation. The latest records under a sidebar page start closed, also on the active route, and the sidebar and phone menu must scroll when they hold more than fits.

## Travel visibility and traveller feedback

Active staff can view shared travel plans and safe post-tour traveller responses. JC links in travel retain ordinary JC scope. Staff manage their own travel; HR, Operations Head and directors/admins manage others. External tour-manager contacts retain VIEW_TOUR_MANAGERS; Operations Head and directors/admins maintain them. Feedback request creation/revocation requires the whole JC, not one group, plus an existing management permission. Public feedback links grant submission only, without staff, Account or Journey access.

While a trip is open in the customer app, each traveller can also send the same six comments and up to eight photos from the app (`convex/customerTripFeedback.ts`), once, from the trip's last day in India (their Travel Batch's, when it has its own dates). Operations with the whole Job Card can close and reopen this in the Feedback part of the Traveller app tab, also ahead of the day, but not open it before that day (`travelerFeedback:getAppFeedback`, `setAppFeedbackOpen`); feedback links are not affected. The responses appear with the links' responses, with `source: "app"`. The app's own request is never listed as a link and cannot be opened or revoked as one. Deleting a traveller deletes the feedback they sent from the app.

See [Team travel](TEAM_TRAVEL.md) and [Traveller feedback](TRAVELER_FEEDBACK.md).
