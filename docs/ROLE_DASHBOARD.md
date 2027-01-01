# Citius Connect role dashboard

The portal home (`/portal`) is one set of parts in a different order for each kind of staff member. `dashboardPersona.js` picks the persona from permissions and owns the order (`HOME_ROWS`); a block the person may not read is left out, along with its subscription.

| Persona | Order |
| --- | --- |
| Sales | own queries that need them, totals, pipeline, trend and open queries, follow-ups, departures |
| Contracting | queries waiting for costing, totals, pipeline, follow-ups, changes |
| Operations | departures, queues and follow-ups, totals, changes |
| Ticketing | departures, queues and follow-ups, changes |
| Finance | overdue balances, one line while payments do not match ([Payment review](PAYMENT_REVIEW.md)), decisions, totals, received against outstanding, follow-ups, departures |
| HR | leave requests, decisions, who is away |
| Director/Admin | decisions, totals, trend and pipeline, departures, follow-ups and queues, operations readiness and ticket attention, department workflow and my team, changes and workload |

`useHomeData.js` opens only the reads whose blocks are shown. The bounded reads are in `convex/crm/dashboardHomeReads.ts`. Each queue shows three rows or cards with its true count beside the heading, and "See all" opens the full list. Departures also open in place ("Show 2 more"): the server sends the next six, and when more leave the section says "6 of 9 shown". Every "See all" beside a count opens the counted records only: "Away this week" counts people, and its list shows their leave. Follow-ups come from several lists, so their "See all" opens the rest in place, and their count has a plus sign when the summary sent as many as it can (eight follow-ups or five assignments). A decision appears on the home only for someone who can take it on its own page, through the same command and confirmation. Approve is a button in the row; the other choices are in the row's menu, and the window they open names the request.

An approval's row names its Job Card, or "Office", by the rule of the Approvals page (`presentApprovalJobCard`): a person who gets "No access" there gets no number here. The number is a link only for a person who may open Job Cards. The request number is in the drawer and in the names of the buttons.

The Director home has four blocks from before the December 2026 redesign, below what needs a person. **Operations readiness** says how many travellers miss details, a passport, a visa, a room or a tour manager, and how much money came in; each row opens the travellers it counts (`READINESS_FIGURES` in `homeModel.js` is the one place for those addresses). A visa counts as ready when it is approved or not needed **and** there is a visa record behind that (`isVisaReady` in `figureLists.ts`); every traveller is added with one, so without it nobody has said anything about the visa. **Ticket attention** takes the ticket counts out of the follow-up queues, as readiness takes the rooms and the workflow what Contracting costs, and groups that leave soon stay in the departures. **Department workflow** has one number for each department. **My team** names up to six people who share a role with the reader. Lost queries by type are a tab of **Pipeline and queries**.

A card of a group that leaves soon gives the day, the client, the Job Card number, the first place and the pax, then only what is still missing: visas, rooms, tickets, travellers or a tour manager. When nothing is missing it has one green line. A count that was cut keeps its plus sign.

## Primary metric contract

`dashboardMetrics.js` is the single registry for the Sales, Contracting, Operations, Ticketing, Finance, HR, and Director/Admin KPI sets. Each set:

- contains no more than six primary metrics;
- is filtered again through the signed-in user's permissions;
- uses stable metric IDs rather than display labels;
- resolves to the list of exactly the records it counts, for the selected date range; and
- excludes query-type reporting, which remains a secondary reporting surface.

`FIGURES` in `convex/crm/figureLists.ts` holds, for each number, the page its link opens and the filters that leave the counted records. The server counts, the stored totals, the links and the lists all read their condition there, so a number and its list cannot follow two rules. A set that no single status names, such as every order still open, is a value of the page's **Show** filter (`f_show`). `src/components/portal/figureLists.convex.integration.ts` counts each number of every role and opens its list. A number without such a list is not a link.

A total's remark is short: an arrow and a number for a change, "83 unpaid invoices" for an amount. The whole sentence and the whole amount are in its title and are what a screen reader reads.

The metric grid rejects more than six entries instead of silently truncating them.

Directors, Admin and Heads read stored totals, which count every record. When `METRIC_VERSION` goes up, a scheduled job counts them again; until it ends these readers get the newest 240 rows as below, with a plus sign. The Ticket Dashboard adds up the stored totals of the Job Cards a person may open, which it finds by looking at every one of them, and shows no figure when the company has more than one read can take. For everyone else the summary reads the newest 240 rows of each record type and then keeps their own. `partialTotals` names every total that may miss older rows, `totalsFromNewest` is set beside it, and the page says so. `getHomeQueries` counts a person's own queries by index and is not cut this way.

Three figures have no stored total and are counted from rows for every role:

- "Job Cards Pending" is the Job Card queue page's own read, up to 100 orders.
- "Proposal with Contracting" adds the older queries that still wait to be costed to the newest 240, up to 100 of each status.
- "Departures in 30 days" is the total of the departures list on the same home. It holds every group that leaves in that time, so a period does not change it. When that list could not be loaded, the total is the summary's own.

A queue that reached its limit shows a plus sign, such as "100+". "Team workload" counts the newest 240 queries and Job Cards and says so when there are more.

## Freshness and dates

`DashboardCoverageNotice` remains visible whenever aggregate coverage is incomplete or stale. It states that values may be partial and shows the last successful completion when available. "Data as of" and "Period" are written only while they matter: the data is stale, a total is cut, or a total does not follow the period. The line under the greeting keeps its height when it is empty. The shared period controls retain the portal's DD/MM/YYYY display rules, and the action/period row uses a stable grid layout so changing the range does not reposition quick actions at desktop widths.

The period is All time, 30d, This month or Custom. The From and To boxes show only for Custom, and are there from the start when the page opens with dates that are no preset. A preset closes them, and **Clear dates** goes back to All time. The phone's period window works the same way. While a period is on, the heading of the totals names it ("Totals, last 30 days").

## Verification

The dashboard contract is covered by:

- pure persona and permission tests;
- mounted tests of each home's order, permissions, subscriptions, loading, empty and decision states;
- mounted partial/stale aggregate-notice tests;
- Convex summary and drill-down path parity tests; and
- signed-in desktop and 390px browser checks when least-privilege role sessions are available.
