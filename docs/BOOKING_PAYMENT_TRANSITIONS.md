# Booking payment transition policy

## Decision

A payment failure is recoverable when the trusted provider later confirms the same booking order through a new, unique provider-event identity. Failure is not a client-authorized state transition, and a refunded booking is terminal. A confirmed booking cannot be downgraded by a late failure.

This policy reflects asynchronous provider delivery: a failure notification may arrive before a valid captured-payment callback. Recovery reuses the pending booking order but requires an authenticated server callback and an auditable provider event.

## Server contract

- Anonymous callers cannot invoke payment transitions; the server-to-server Convex mutations require the payment mutation secret.
- Every callback has a stable `providerEventId`, stored in `bookingPaymentEvents` with the transition, before/after status, outcome, reason, and timestamp.
- Replaying the same event is idempotent. Reusing its identity for another transition is rejected.
- `pending -> failed -> confirmed` is allowed after a valid capture and debits inventory once.
- `confirmed -> failed` is ignored, `confirmed -> confirmed` is idempotent, and `refunded -> confirmed` is rejected without inventory change.
- A captured payment that cannot be given a booking is recorded, never thrown: a throw would undo the write and leave no trace of the money. See [Payments held for staff](#payments-held-for-staff).
- A refund is remembered by payment, whatever state the booking is in. A later capture of a fully refunded payment does not confirm, and a refund of one payment neither blocks nor refunds a booking that another payment on the same order pays for.
- Confirmation carries the paid amount and currency from the provider: the signed `payment.captured` webhook entity, or for checkout verification the payment the server fetches from Razorpay (never values from the browser; the fetched payment must belong to the signed order and be `authorized` or `captured`). A paid amount or currency that differs from the booking's `totalAmount`/`currency` (under- or overpayment) does not confirm: no seats, invoice or email. The booking keeps its status, `paymentCases` records expected vs paid, and each attempt is logged in `bookingPaymentEvents` with outcome `amount_mismatch` for staff to reconcile or refund. Replays keep reporting the mismatch.
- `createPendingBooking` is server-only (payment mutation secret, called by `/api/create-order` on behalf of the signed-in customer). It must be given the Razorpay order amount and refuses when the trip price no longer produces it, and it refuses a second booking for an order that already has one, so one payment can confirm at most one booking.
- Customer-facing responses use opaque operational messages and never include callback secrets or signature details.

- The first accepted confirmation also schedules a follow-up mutation that issues the booking's GST tax invoice (or records it as not configured) and queues the customer confirmation email; a failure there never affects the payment transition. The accepted `confirmed -> refunded` transition stores the Razorpay refund reference and amount and schedules one refund email. Duplicate and later events add neither; see [Booking emails and invoices](BOOKING_EMAILS_AND_INVOICES.md).

## Payments held for staff

The rule: a fully refunded payment never ends confirmed, and money taken always ends as a booking or as a recorded case.

A held payment changes neither the booking's status nor the seats, and sends no invoice or email. `bookings.paymentCases` lists the cases, one entry per payment, with reason, expected and paid amounts, payment id and `refundedAmount`. An entry is open until `refundedAmount` reaches `paidAmount`; a later case never hides an earlier one. `bookingPaymentEvents` keeps every attempt, with the reason as the `outcome`.

The list holds 20 entries. A full list drops closed ones first; if all are open, the newest is only in the event log. Older rows may carry the single `paymentMismatch` field instead: it is read as one more entry and moves into the list the next time a case is written. Nothing writes it any more.

| Reason | When |
| --- | --- |
| `amount_mismatch` | The amount or currency is not what the booking owes. |
| `seats_unavailable` | The trip sold out after the customer paid. |
| `trip_missing` | The booking's trip no longer exists. |
| `partly_refunded` | Part of the money went back before the capture arrived. The remainder is with Citius, and confirming would sell a full booking for a part payment, so staff decide. |
| `second_payment` | Another payment on the order had already confirmed the booking, which stays confirmed. |
| `booking_refunded` | Another payment on the order had already been refunded with the booking, which stays refunded. |

- A held payment stays held, even if a seat frees up before the other road (checkout or webhook) reports the same payment. Staff may already be refunding it.
- A capture of a payment already refunded in full is logged with outcome `refunded_before_capture`. Nothing is owed, so it is not a case.
- A refund that does not touch the booking is logged with outcome `recorded` and its `refundAmount`. The webhook passes the order id from the refund's payment entity, because before a capture the booking may not know the payment id.
- Bookings from the old site are confirmed without a payment id. The first captured or refunded payment heard of on their order is taken as theirs and its id is stored: a repeated capture is ignored, a refund marks the booking refunded, and only another payment after that is a `second_payment`.
- An event that matches no booking is acknowledged, because not every Razorpay payment is a booking, and written to the server log with its type and provider ids only. A refund is also kept in the event log by payment (outcome `booking_not_found`, no `bookingId`), so a later capture of that payment does not confirm.
- A recorded case is answered 2xx (`payment.held`, `payment.already_refunded`), so Razorpay does not retry it. Anything that throws (Convex unreachable, wrong secret) is answered 500 and is retried.
- Unchanged: any refund of the payment that confirmed a booking, even a partial one, marks the booking refunded.
- No Staff Workspace screen or alert shows `paymentCases` yet. They can be read only in the Convex dashboard, and each capture held or mismatched through the webhook also writes an error line in the server log.

The executable contract lives in `convex/bookings.ts`; the callback ordering and inventory cases live in `convex/bookingsPaymentTransitions.test.ts`, refunds and captures in any order in `convex/bookingPaymentOrder.convex.integration.ts`, and the email and invoice side effects in `convex/bookingCustomerEmails.convex.integration.ts`.

## Going back

Once a row holds `paymentCases` or `refundAmount`, or an event without a `bookingId`, the older schema no longer accepts the data. Undo this behaviour with a new commit that keeps the schema fields, never by redeploying the older version.
