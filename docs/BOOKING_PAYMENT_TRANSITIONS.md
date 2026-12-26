# Booking payment transition policy

## Decision

A payment failure is recoverable when the trusted provider later confirms the same booking order through a new, unique provider-event identity. Failure is not a client-authorized state transition, and a refunded booking is terminal. A confirmed booking cannot be downgraded by a late failure.

This policy reflects asynchronous provider delivery: a failure notification may arrive before a valid captured-payment callback. Recovery reuses the pending booking order but requires an authenticated server callback and an auditable provider event.

The provider is Cashfree. The columns `razorpayOrderId`, `razorpayPaymentId` and `razorpaySignature` keep their older names and hold the provider's order and payment ids; nothing writes the signature any more. New bookings carry `paymentProvider: "cashfree"`; older rows have no value.

## The three roads

| Road | What it does |
| --- | --- |
| `POST /api/create-order` | Checks the `payments.cashfree_new_order` control, creates one Cashfree order (`cit_bk_` and random characters) for exactly the booking's amount, then the pending booking. Returns `orderId`, `paymentSessionId`, `environment`, amount and currency for a checkout page. Cashfree needs a phone number, so a customer whose profile has none with a country code is asked to add one (400). |
| `POST /api/verify-payment` with `{ orderId }` | For the customer coming back from checkout. Only the signed-in purchaser of the order gets past the first step (`bookings.getMyPaymentOrder`). The server then asks Cashfree for the order and its payments, and confirms on a captured `SUCCESS` payment. With more than one it leaves the choice to the webhook. |
| `POST /api/webhooks/cashfree` | Cashfree's signed notifications. It works whatever the payment switches say, because money already on its way has to be recorded. |

The webhook checks the signature over the raw body before reading it, then sends orders starting `cit_bk_` to `convex/bookings.ts` and every other payment or refund to the payment links (`crm/paymentLinkEvents`). A refund that names no order goes to the bookings first, and to the links when no booking knows its payment.

| Answer | When |
| --- | --- |
| 200 | Applied, a repeat, held for staff, or a type we do not use. |
| 400 | Signed, but not readable: not JSON (form data included), or an id or amount is missing. The log names the field, never its value. |
| 401 | The signature is missing or wrong. |
| 500 | Convex refused or was unreachable. Cashfree retries. |
| 503 | A `CASHFREE_*` setting or the payment mutation secret is missing or wrong. |

## Server contract

- Anonymous callers cannot invoke payment transitions; the server-to-server Convex mutations require the payment mutation secret.
- Every callback has a stable `providerEventId`, stored in `bookingPaymentEvents` with the transition, before/after status, outcome, reason, and timestamp.
- Replaying the same event is idempotent. Reusing its identity for another transition is rejected.
- `pending -> failed -> confirmed` is allowed after a valid capture and debits inventory once.
- `confirmed -> failed` is ignored, `confirmed -> confirmed` is idempotent, and `refunded -> confirmed` is rejected without inventory change.
- A captured payment that cannot be given a booking is recorded, never thrown: a throw would undo the write and leave no trace of the money. See [Payments held for staff](#payments-held-for-staff).
- A refund is remembered by payment, whatever state the booking is in. A later capture of a fully refunded payment does not confirm, and a refund of one payment neither blocks nor refunds a booking that another payment on the same order pays for.
- Confirmation carries the amount and currency from Cashfree: `order_amount` of the signed `PAYMENT_SUCCESS_WEBHOOK`, or of the order and payment the server fetches for checkout verification, never values from the browser. `payment_amount` is not used, because it can include a fee charged on top. An amount or currency that differs from the booking's `totalAmount`/`currency` (under- or overpayment) does not confirm: no seats, invoice or email. The booking keeps its status, `paymentCases` records expected vs paid, and each attempt is logged in `bookingPaymentEvents` with outcome `amount_mismatch` for staff to reconcile or refund. Replays keep reporting the mismatch.
- One refund counts once. Cashfree can report it as `REFUND_STATUS_WEBHOOK` and as `AUTO_REFUND_STATUS_WEBHOOK`, so its event identity is the refund, `cashfree:refund:<cf_refund_id>`, and the event row stores `refundId`. Only a refund with status `SUCCESS` counts; Cashfree also reports one it gave up on.
- A part refund never ends a booking. While the refunds of the payment that confirmed it add up to less than the booking's total, it stays `confirmed` with its seats, and `refundAmount` and `refundReference` show the running total and every refund id. The refund that reaches the total marks it `refunded`, once. The total is added up from the event rows, so order and repeats do not change it.
- `createPendingBooking` is server-only (payment mutation secret, called by `/api/create-order` on behalf of the signed-in customer). It must be given the payment order's amount and refuses when the trip price no longer produces it, and it refuses a second booking for an order that already has one, so one payment can confirm at most one booking.
- Customer-facing responses use opaque operational messages and never include callback secrets or signature details.
- The first accepted confirmation also schedules a follow-up mutation that issues the booking's GST tax invoice (or records it as not configured) and queues the customer confirmation email; a failure there never affects the payment transition. The accepted `confirmed -> refunded` transition schedules one refund email with the whole amount and every refund id. A part refund, a duplicate and a later event send nothing; see [Booking emails and invoices](BOOKING_EMAILS_AND_INVOICES.md).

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
- A refund that does not touch the booking is logged with outcome `recorded` and its `refundAmount`. The webhook passes the refund's order id, because before a capture the booking may not know the payment id.
- Bookings from the old site are confirmed without a payment id. The first captured or refunded payment heard of on their order is taken as theirs and its id is stored: a repeated capture is ignored, a full refund marks the booking refunded, and only another payment after that is a `second_payment`.
- An event that matches no booking is acknowledged, and written to the server log with its provider ids only. A refund is also kept in the event log by payment (outcome `booking_not_found`, no `bookingId`), so a later capture of that payment does not confirm. A repeat of it gives the same answer, so a retry still reaches the payment links.
- A recorded case is answered 2xx (`booking.held`, `booking.amount_mismatch`, `booking.already_refunded`), so Cashfree does not retry it. Anything that throws (Convex unreachable, wrong secret) is answered 500 and is retried.
- A part refund that arrives before its capture holds the payment (`partly_refunded`), while the same refund after the capture leaves the booking confirmed. The money shown is the same either way.
- When a customer pays one order twice, the first capture we hear of confirms the booking and the other is a `second_payment`. If Cashfree then refunds the one that confirmed, the booking turns refunded and the other payment stays an open case for staff.
- A refund's currency is not compared with the payment's; its amount is taken to be in the same one.
- No Staff Workspace screen or alert shows `paymentCases` yet. They can be read only in the Convex dashboard, and each capture held or mismatched through the webhook also writes an error line in the server log.

The executable contract lives in `convex/bookings.ts`; the callback ordering and inventory cases live in `convex/bookingsPaymentTransitions.test.ts`, payments and refunds in any order, random and exhaustive, from the webhook's text to the stored booking in `convex/bookingPaymentOrder.convex.integration.ts`, and the email and invoice side effects in `convex/bookingCustomerEmails.convex.integration.ts`.

## Going back

Once a row holds `paymentCases`, `refundAmount` or `paymentProvider`, or an event has a `refundId` or no `bookingId`, the older schema no longer accepts the data. Undo this behaviour with a new commit that keeps the schema fields, never by redeploying the older version.
