# Payment review

Finance's list of Cashfree payments that do not match a booking or an invoice: `/portal/payment-review`. It is off until an Admin switches on **Payment review** (`payments.payment_review`) in Live Feature Controls. While it is off, the page is not in the menu, the Finance home has no line about it, and the server gives no rows. The menu asks once when the workspace opens, so a page that was open before shows the line after a reload.

It moves no money and sends nothing. Refunds are made in Cashfree, and only Cashfree's signed notices change a booking or an invoice ([Payment links](PAYMENT_LINKS.md#money), [Booking payments](BOOKING_PAYMENT_TRANSITIONS.md#payments-held-for-staff)).

| Part | Where |
| --- | --- |
| Who sees what, and the mark | `convex/crm/paymentReview.ts` |
| What is wrong with one booking, payment, invoice or link | `convex/crm/paymentReviewProblems.ts` |
| Reading everything, a page at a time | `convex/crm/paymentReviewWalk.ts` |
| The job that notes where something is wrong | `convex/crm/paymentReviewJob.ts` |
| Recording a website payment that has no booking | `convex/unbookedPayments.ts` |
| Words for each kind | `src/components/portal/paymentReview/paymentReviewWords.ts` |
| Page and side panel, and reading page after page | `src/components/portal/paymentReview/` |
| Line on the Finance home | `src/components/portal/dashboard/HomePayments.js` |

## What is on it

| It says | Read from | It goes when |
| --- | --- | --- |
| Wrong amount paid; Paid, no seat left; Paid, trip not found; Paid twice; Paid again after a refund; Refund amount not known | the open `paymentCases` of a website booking | Cashfree has refunded all of it |
| Paid, no booking found | `unbookedPayments`: a payment for a website order (`cit_bk_`) that no booking has | a booking is paid with it or holds it as a case, or all of it is refunded |
| Paid, not on its booking | the same, when a booking with that order was saved after the notice and does not have the payment | the same |
| Unknown payment | `paymentLinkFacts` that lead to no payment link here | it is refunded, or a later notice names our link |
| Not in rupees | a payment on one of our links in another currency. Only rupees are added automatically. Staff may have added it to Received already, so look there first | it is refunded |
| Other currency added as rupees | the same, from before the ledger knew better: the bare number was added to the invoice as rupees | it is refunded, which also takes the wrong amount off. Part of it refunded: the wrong amount comes off, and the rest is **Not in rupees** |
| More received than asked | an invoice with a paid link | the invoice is corrected or the difference refunded |
| Link paid too much | a link that brought more than its own amount, whatever its invoice asks for | the extra is refunded |
| Refund not taken off | `paymentLinks.unappliedRefundMinor` | somebody marks it |
| Paid on a deleted invoice | a link with money whose invoice is gone | it is refunded |
| Expired link still open | a link past its end that is still open | **Check status** or **Cancel link** on the invoice closes it |

- The extra on a link has no row of its own when the invoice's row already covers all of it.
- A refund that names only its order comes off that order's payments one after another, by payment id. With two payments of the same amount nobody can say which one went back, so look at the whole order in Cashfree.
- **Other currency added as rupees** is how staff find invoices that were counted wrongly before the rule in [Payment links](PAYMENT_LINKS.md#a-payment-in-another-currency). They are not repaired automatically, and a notice that only comes again leaves the invoice and the mark alone. Correct the received amount by hand, or refund the payment, whose notice takes the wrong amount off. Do only one of the two.

### What is not on it

- A website payment without a booking from before `unbookedPayments` existed (January 2027). It is only in the server log and in Cashfree: look there for orders starting `cit_bk_`. The page says so.
- A payment whose notice could not be read, such as one without an amount. Cashfree is answered 400, and the server log has its ids.
- A refund of a website order that does not name its payment. The webhook refuses it (400), so the payment stays on the list until somebody marks it.
- A payment whose notice never arrived: see [When a payment notice is lost](PAYMENT_LINKS.md#when-a-payment-notice-is-lost).
- The 21st open payment of one booking ([why](BOOKING_PAYMENT_TRANSITIONS.md#payments-held-for-staff)).

## A website payment without a booking

1. `confirmBookingByOrderId` finds no booking for a `cit_bk_` order. It answers as it always did, and schedules `unbookedPayments.record` for 2 minutes, 1 hour and 1 day later. Nothing else in the booking code changed, and a payment that has its booking never gets there.
2. The first look waits because a second notice can put the payment on its booking a moment later. The other two do nothing when the row is there, and write it when the first one failed. They do not depend on Cashfree, which was answered 200 and does not send the notice again. If all three fail within the day, only the server log has the payment until Cashfree sends another notice.
3. There is one row for each Cashfree payment id. It holds the order id, payment id, amount, currency and two times, and nothing about the customer. The first amount stands.
4. A booking with the same order does not end the row: it has to carry this payment (`carriesPayment`), as the payment behind it or as an open case with a row of its own. A booking that was saved after the notice does not get the money automatically. Only another notice of that payment, or `POST /api/verify-payment` by the customer, brings it there; no page of the site calls that route today, and nothing asks Cashfree on a schedule.
5. Refunds are read from `bookingPaymentEvents`, which keeps them by payment id also without a booking, in any order of arrival.
6. It is recorded while Payment review is off. It moves no money, books nothing and tells nobody.

## How it finds them

1. Problems are kept as records of their own (`paymentReviewFinds`), which hold only the id of a booking, payment notice, invoice, link or payment without a booking.
2. Every ten minutes a job reads what changed since it last looked, by time, and notes where something is wrong. `paymentReviewProgress` holds how far it got. A new run leaves one alone that is still going on.
3. The page reads those notes and everything newer than the job has reached, a page at a time to the end. The job stays ten minutes behind, because a record can appear a moment after the time written on it.
4. So the page does not depend on the job. Without it the page is slower, never wrong.
5. Every row is worked out from the live records at the moment it is read. It goes as soon as it is settled, and the note goes a day later.
6. The code that takes in Cashfree's notices reads none of these tables. It only schedules the record of [a payment without a booking](#a-website-payment-without-a-booking). If the job fails, no payment is held up: the page reads more itself, and the next run starts where the last one ended.
7. Writing the notes from that code instead was rejected: every later writer of an invoice or link would have to remember it, and one that forgets is a silent "all is well".
8. A flag on the link was rejected too: whether an invoice is overpaid also changes when staff edit it.

9. An invoice or an order is worked out once for each read, however many links or payments lead to it.
10. Records are worked through one after another. The first of a page, or of a step of the job, is always finished, and the heaviest one there can be fits into one read by itself. The next is begun only while there is room. So every page and step ends later than it began.
11. The job goes on at once only after a step that got further, and for at most 1,000 steps. Otherwise it waits for its next ten minutes.
12. A record with far more notices than a real one has cannot stop the others. A link with too many to count shows all the same, and its mark ends at its next change. An order with more than 100 notices, a payment with more than 20, or a record that fails is one row, **Could not be read**, with the Cashfree order id where there is one. It cannot be marked. Who sees only some invoices is not shown that row unless it is an invoice of theirs, and is told that something could not be worked out.

The page says **Every payment on record matches** only after the server said that nothing is left to look at, and only when nobody marked a payment. Otherwise it says how many are marked, with a button that shows them. While it is loading, when a part could not be read, and when there is more than 20 pages (about 2,000 records), it says that the list is not complete. The home line does the same.

### Older payments

They need no step of their own: after the switch goes on, the first runs of the job walk through all of them. Until then the page says that it is not complete. To see first what will be on it, run the dry run on the exact deployment. It works while the switch is off, writes nothing and returns counts by kind for one page:

```sh
bunx convex run crm/paymentReviewJob:dryRun '{"cursor":null}'
```

Run it again with the returned `next` as `cursor` until `next` is null, and add up `kinds`. A payment and its link can be on two pages, so a sum can be a little high.

## Who

- Reading needs `view:finance`. A payment of an invoice shows to whoever may open that invoice. Website bookings and unknown payments belong to no Job Card and show only to people who may change invoices.
- **Mark as checked** needs what changing the invoice needs: `manage:finance` and a Job Card the person may change. It takes a reason, keeps the name, and can be undone; both stay on record in `paymentReviewChecks` for eight years.
- A mark is for this one problem: its kind, its amounts, and the payments and refunds behind it. A new payment or refund, or another kind of problem on the same invoice, is a new row that nobody has checked. A late second notice of the same payment changes nothing.
- One thing it cannot tell apart: a received amount that staff type in, correct, and type in again exactly as it was, with no payment in between. That mark still counts.
- When two people mark at once, the first mark stays, and the second person is told that their reason was not saved. **Put it back on the list** takes away only the mark that person was looking at.
- Who may not change invoices sees only those of the invoices they may open, and an empty page says that. A payment whose invoice and Job Card were both deleted belongs to the whole company.
- An ended link cannot be marked, because its amount stays blocked until it is closed.

Dates and times are in India time, like those of Payment links.

## Tests

- `convex/unbookedPayments.convex.integration.ts` runs random notices, repeats, failed tries, refunds, late bookings and failed writes for website orders, and compares the page with a plain list: shown is what was paid, not fully refunded and not carried by a booking.
- `convex/crm/paymentReviewRandom.convex.integration.ts` runs random payments, repeats, late notices, refunds, edits, deletions, marks and runs of the job in random order, and compares every step with a slow and simple count.
- `convex/crm/paymentReviewCheck.convex.integration.ts` holds the probes of an independent check.
- `convex/crm/paymentReviewMixes.convex.integration.ts` puts heavy and light invoices and records that fail in random order, and checks that every page and step moves on, that nothing is missing and that the job ends. `paymentReviewRound2` and `paymentReviewRound3` beside it hold the later probes of the independent check.
- `convex/crm/paymentReview.convex.integration.ts` covers each kind, who may see and mark, and the switch.
