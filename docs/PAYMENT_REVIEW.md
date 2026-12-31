# Payment review

Finance's list of Cashfree payments that do not match a booking or an invoice: `/portal/payment-review`. It is off until an Admin switches on **Payment review** (`payments.payment_review`) in Live Feature Controls. While it is off, the page is not in the menu, the Finance home has no line about it, and the server gives no rows. The menu asks once when the workspace opens, so a page that was open before shows the line after a reload.

It moves no money and sends nothing. Refunds are made in Cashfree, and only Cashfree's signed notices change a booking or an invoice ([Payment links](PAYMENT_LINKS.md#money), [Booking payments](BOOKING_PAYMENT_TRANSITIONS.md#payments-held-for-staff)).

| Part | Where |
| --- | --- |
| Finding the payments, and the mark | `convex/crm/paymentReview.ts` |
| Words for each kind | `src/components/portal/paymentReview/paymentReviewWords.ts` |
| Page and side panel | `src/components/portal/paymentReview/` |
| Line on the Finance home | `src/components/portal/dashboard/HomePayments.js` |

## What is on it

| It says | Read from | It goes when |
| --- | --- | --- |
| Wrong amount paid; Paid, no seat left; Paid, trip not found; Paid twice; Paid again after a refund; Refund amount not known | the open `paymentCases` of a website booking | Cashfree has refunded all of it |
| Unknown payment | `paymentLinkFacts` that lead to no payment link here | it is refunded, or a later notice names our link |
| Not in rupees | a payment on one of our links in another currency | it is refunded |
| More received than asked | an invoice with a paid link | the invoice is corrected or the difference refunded |
| Refund not taken off | `paymentLinks.unappliedRefundMinor` | somebody marks it |
| Paid on a deleted invoice | a link with money whose invoice is gone | it is refunded |
| Ended link not closed | a link past its end that is still open | **Check status** or **Cancel link** on the invoice closes it |

It looks at the newest 100 records of each kind, and says so when there are more. Nothing is stored for a row, so older payments show without a backfill.

## Who

- Reading needs `view:finance`. A payment of an invoice shows to whoever may open that invoice. Website bookings and unknown payments belong to no Job Card and show only to people who may change invoices.
- **Mark as checked** needs what changing the invoice needs: `manage:finance` and a Job Card the person may change. It takes a reason, keeps the name, and can be undone; both stay on record in `paymentReviewChecks` for eight years.
- A mark is for this problem with this amount. When the amount changes, it is a new row.
- An ended link cannot be marked, because its amount stays blocked until it is closed.
