# Booking payment transition policy

## Decision

A payment failure is recoverable when the trusted provider later confirms the same booking order through a new, unique provider-event identity. Failure is not a client-authorized state transition. A confirmed booking cannot be downgraded by a late failure.

A booking's state follows from everything known about the money on its order, never from the latest event alone ([the rule](#the-rule)). So a refund ends a booking only when no full payment for it is left.

This policy reflects asynchronous provider delivery: a failure notification may arrive before a valid captured-payment callback. Recovery reuses the pending booking order but requires an authenticated server callback and an auditable provider event.

The provider is Cashfree. A booking holds its order and payment ids in `providerOrderId` and `providerPaymentId`, and for now under two older names too: see [Booking provider ids](BOOKING_PROVIDER_IDS.md). New bookings carry `paymentProvider: "cashfree"`; older rows have no value.

## The three roads

| Road | What it does |
| --- | --- |
| `POST /api/create-order` | Checks the `payments.cashfree_new_order` control, creates one Cashfree order (`cit_bk_` and random characters) for exactly the booking's amount, then the pending booking. Returns `orderId`, `paymentSessionId`, `environment`, amount and currency for a checkout page. Cashfree needs a phone number, so a customer whose profile has none with a country code is asked to add one (400). |
| `POST /api/verify-payment` with `{ orderId }` | For the customer coming back from checkout. Only the signed-in purchaser of the order gets past the first step (`bookings.getMyPaymentOrder`). The server then asks Cashfree for the order, its payments and, when one went through, its refunds. It confirms on the one captured `SUCCESS` payment that has not been refunded in full: Cashfree keeps calling a refunded payment successful, so its refunds have to be added up. Every refund counts except `CANCELLED` and `REJECTED` ones, so one still on its way does too: such a payment does not confirm, and the customer hears that a refund was started but the money is not back (`refund_pending`). Only a refund Cashfree calls `SUCCESS` is called returned. A partly refunded payment may confirm. With two payments left it answers 503 and leaves the booking to the webhook. When the refunds cannot be read it also answers 503 and confirms nothing. |
| `POST /api/webhooks/cashfree` | Cashfree's signed notifications. It works whatever the payment switches say, because money already on its way has to be recorded. |

The webhook checks the signature over the raw body before reading it, then sends orders starting `cit_bk_` to `convex/bookings.ts` and every other payment or refund to the payment links (`crm/paymentLinkEvents`). A refund that names no order goes to the bookings first, and to the links when no booking knows its payment.

| Answer | When |
| --- | --- |
| 200 | Applied, a repeat, held for staff, or a type we do not use. |
| 400 | Signed, but not readable: not JSON (form data included), or an id or amount is missing. The log names the field, the event type and the ids that Cashfree or this site made, never another value. |
| 401 | The signature is missing or wrong. |
| 500 | Convex refused or was unreachable. Cashfree retries. |
| 503 | A `CASHFREE_*` setting or the payment mutation secret is missing or wrong. |

## The rule

`settleBooking` in `convex/lib/bookingPaymentHold.ts` works the booking out again after every new event, from all events on its order. A full payment is one of exactly the booking's amount and currency. Citius keeps it until its refunds add up to that amount.

| What is known | Booking |
| --- | --- |
| Citius keeps a full payment, and it has the seats | `confirmed` |
| Citius keeps a full payment that got no seats | `pending`, with an open case for staff |
| There were full payments and all have gone back | `refunded` |
| No full payment, and a try failed | `failed` |
| Nothing | `pending` |

- Automatic and staff refunds count alike. While the trip has room, the same facts give the same status and open cases, in every order and however often each event comes, and the last email always matches a confirmed or refunded booking. Whether a refunded booking has seats does depend on the order: see [Seats](#seats).
- With two full payments, one stands behind the booking (`providerPaymentId`) and the other is an open `second_payment` case. When the first has gone back in full, the other takes its place and its case closes. The booking, seats and invoice stay, and no email goes out. Which of the two stands behind it while both are kept is the one we heard of first: only this label depends on order.
- **A payment that arrives after the refund.** If payment A is refunded in full before we have heard of payment B, `refunded` is true at that moment, and the customer gets the refund email. When B arrives, the booking is confirmed again and a new confirmation email follows. An unsent refund email is dropped. A booking that never had seats needs free ones for this; without them B is held (`seats_unavailable`) and the booking turns `pending`.
- A payment asks for seats once, when it is first heard of. A held one does not ask again, but it does take over from a refunded payment on a booking that still has its seats.

### Seats

A booking takes its seats once in its life, the first time it is confirmed; `inventoryDebitedAt` records when. **A refund leaves them taken.** Staff put them back on sale by hand, by changing the trip's `availableSeats` in the Convex dashboard; no Staff Workspace screen does it.

| Order of events | Seats at the end |
| --- | --- |
| Payment, full refund | Taken, booking `refunded` |
| Full refund, then its payment | Never taken, booking `refunded` |
| Payment held for want of a seat, then its full refund | Never taken, booking `refunded` |
| Payment A, its full refund, payment B | Taken once, by A. B confirms with the same seats, even if the trip is sold out |
| Full refund of A, payment A, payment B | Taken once, by B. Held if the trip is sold out |

- So a refunded booking has seats to put back only if `inventoryDebitedAt` is set. Bookings from the old site that were refunded before this rule lack it too, and the row does not say whether their seats went back; a further payment takes seats for them.
- The code does not see seats put back by hand. If a further payment then confirms the booking, it takes none, and staff have to take them off the trip again.
- Bookings confirmed on the old site have their seats without `inventoryDebitedAt`; a refund here sets it, to when they were confirmed if that is known.

## Server contract

- Anonymous callers cannot invoke payment transitions; the server-to-server Convex mutations require the payment mutation secret.
- Every callback has a stable `providerEventId`, stored in `bookingPaymentEvents` with the transition, before/after status, outcome, reason, and timestamp.
- Replaying the same event is idempotent and changes nothing. Reusing its identity for another transition is rejected. A capture replay reports the booking as its money now stands: a payment behind the booking reports the paid booking (or the refunded booking once it has also gone back), a payment refunded in full reports refunded, never an old hold, a payment still held keeps reporting its hold, and a mismatched payment keeps reporting its mismatch.
- `pending -> failed -> confirmed` is allowed after a valid capture and debits inventory once.
- `confirmed -> failed` is ignored, `confirmed -> confirmed` is idempotent, and `refunded -> confirmed` needs a further full payment, and free seats only if the booking never had any.
- A captured payment that cannot be given a booking is recorded, never thrown: a throw would undo the write and leave no trace of the money. See [Payments held for staff](#payments-held-for-staff).
- A refund is remembered by payment, whatever state the booking is in. A later capture of a fully refunded payment does not confirm, and a refund of one payment neither blocks nor refunds a booking that another payment on the same order pays for.
- Confirmation carries the amount and currency from Cashfree: `order_amount` of the signed `PAYMENT_SUCCESS_WEBHOOK`, or of the order and payment the server fetches for checkout verification, never values from the browser. `payment_amount` is not used, because it can include a fee charged on top. An amount or currency that differs from the booking's `totalAmount`/`currency` (under- or overpayment) does not confirm: no seats, invoice or email. The booking keeps its status, `paymentCases` records expected vs paid, and each attempt is logged in `bookingPaymentEvents` with outcome `amount_mismatch` for staff to reconcile or refund. Replays keep reporting the mismatch.
- One refund counts once. Cashfree can report it as `REFUND_STATUS_WEBHOOK` and as `AUTO_REFUND_STATUS_WEBHOOK`, so its event identity is the refund, `cashfree:refund:<cf_refund_id>`, and the event row stores `refundId`. Only a refund with status `SUCCESS` counts; Cashfree also reports one it gave up on.
- A part refund never ends a booking. On a confirmed booking, `refundAmount` and `refundReference` show the total and ids of the refunds of the payment behind it. The same holds for a refunded one: another payment on the order that went back has its own case or event rows, and is not added in. The totals are added up from the event rows.
- `createPendingBooking` is server-only (payment mutation secret, called by `/api/create-order` on behalf of the signed-in customer). It must be given the payment order's amount and refuses when the trip price no longer produces it, and it refuses a second booking for an order that already has one, so one payment can confirm at most one booking.
- Customer-facing responses use opaque operational messages and never include callback secrets or signature details.
- The first accepted confirmation also schedules a follow-up mutation that issues the booking's GST tax invoice (or records it as not configured) and queues the customer confirmation email; a failure there never affects the payment transition. Becoming `refunded` schedules one refund email with the amount and ids of the refunds of the payment behind the booking, also when the booking was never confirmed because the refund was heard of first or there was no seat. A part refund, a refund of one of two payments and a duplicate send nothing; see [Booking emails and invoices](BOOKING_EMAILS_AND_INVOICES.md).

## Payments held for staff

The rule: a fully refunded payment never ends confirmed, and money taken always ends as a booking or as a recorded case.

A held payment takes no seats and sends no invoice or email. A booking that is not confirmed reads `pending` while Citius holds a full payment for it, not `failed` or `refunded`. `bookings.paymentCases` lists the cases, one entry per payment, with reason, expected and paid amounts, payment id and `refundedAmount`. An entry is open until `refundedAmount` reaches `paidAmount`; a later case never hides an earlier one. `bookingPaymentEvents` keeps every attempt, with the reason as the `outcome`.

The list holds 20 entries. A full list drops closed ones first; if all are open, the newest is only in the event log. Older rows may carry the single `paymentMismatch` field instead: it is read as one more entry and moves into the list the next time a case is written. Nothing writes it any more.

| Reason | When |
| --- | --- |
| `amount_mismatch` | The amount or currency is not what the booking owes. |
| `seats_unavailable` | The trip sold out after the customer paid. |
| `trip_missing` | The booking's trip no longer exists. |
| `partly_refunded` | An older refund of the payment is on record without its amount, so nobody can say what is left. Older rows also have it for any part refund that came before its capture. |
| `second_payment` | Another payment on the order had already confirmed the booking, which stays confirmed. |
| `booking_refunded` | Only on older rows: another payment on the order had been refunded with the booking. |

- A held payment stays held, even if a seat frees up before the other road (checkout or webhook) reports the same payment. Staff may already be refunding it.
- A capture of a payment already refunded in full is logged with outcome `refunded_before_capture`. Nothing is owed, so it is not a case. Without another full payment the booking becomes refunded, as it does when the capture comes first.
- A refund that changes neither the booking's status nor its refund total is logged with outcome `recorded` and its `refundAmount`. The webhook passes the refund's order id, because before a capture the booking may not know the payment id.
- Bookings from the old site are confirmed without a payment id. The first captured or refunded payment heard of on their order is taken as theirs and its id is stored: a repeated capture is ignored, a full refund marks the booking refunded, and only another payment after that is a `second_payment`.
- An event that matches no booking is acknowledged, and written to the server log with its provider ids only. A payment is also recorded for [Payment review](PAYMENT_REVIEW.md#a-website-payment-without-a-booking). A refund is also kept in the event log by payment (outcome `booking_not_found`, no `bookingId`), so a later capture of that payment does not confirm; the row then gets the booking's id. Until then a repeat of it gives the same answer, so a retry still reaches the payment links.
- A recorded case is answered 2xx (`booking.held`, `booking.amount_mismatch`, `booking.already_refunded`), so Cashfree does not retry it. Anything that throws (Convex unreachable, wrong secret) is answered 500 and is retried.
- A refund's currency is not compared with the payment's; its amount is taken to be in the same one.
- [Payment review](PAYMENT_REVIEW.md) shows the open `paymentCases` to Finance once an Admin switches it on. Until then they can be read only in the Convex dashboard. Each capture held or mismatched through the webhook also writes an error line in the server log.

The executable contract lives in `convex/bookings.ts`; the callback ordering and inventory cases live in `convex/bookingsPaymentTransitions.test.ts`, payments and refunds in any order, random and exhaustive, from the webhook's text to the stored booking in `convex/bookingPaymentOrder.convex.integration.ts`, and the email and invoice side effects in `convex/bookingCustomerEmails.convex.integration.ts`.

## Before new orders are switched on

Cashfree has to be told where to send booking notifications, because booking orders do not name an address themselves. Without this step a booking is confirmed only when the customer's browser comes back, and no refund is ever heard of.

1. In Cashfree's dashboard, for each environment in use, add the webhook endpoint `https://<final site host>/api/webhooks/cashfree` with API version `2026-01-01`. Use the host that answers without a redirect (check `www` against the bare domain): do not count on a redirected notification arriving.
2. Make it send these events:

   | Event | `type` in the notification | What we do |
   | --- | --- | --- |
   | Success payment | `PAYMENT_SUCCESS_WEBHOOK` | Confirms the booking |
   | Failed payment | `PAYMENT_FAILED_WEBHOOK` | Marks a pending booking failed |
   | User dropped payment | `PAYMENT_USER_DROPPED_WEBHOOK` | Acknowledged only |
   | Refund | `REFUND_STATUS_WEBHOOK` | Applies a refund that succeeded |
   | Auto refund | `AUTO_REFUND_STATUS_WEBHOOK` | The same, for one Cashfree made itself |
   | Payment link events | `PAYMENT_LINK_EVENT` | Updates a [payment link](PAYMENT_LINKS.md) |

3. In the sandbox, make one payment and refund it, and see the booking turn `confirmed` and then `refunded`. Also make one payment and call `POST /api/verify-payment` for it before any webhook arrives (switch the endpoint off in the dashboard for this): it must answer 200. That call also reads the order's refunds, and Cashfree's documentation does not say what it answers for an order that has none. Any answer other than an empty list gives 503 here, and customers would wait for the webhook.
4. Then switch on `payments.cashfree_new_order`; see [Switching Cashfree on](OPERATIONAL_CONTROLS.md#switching-cashfree-on).

## Payments of the provider before Cashfree

The address that provider used to notify is gone. A payment or refund made there after that never reaches its booking. When staff refund such an old payment, they have to handle the booking by hand as well: its status, its seats and the message to the customer. No Staff Workspace screen does this.

## Going back

Once a row holds `paymentCases`, `refundAmount`, `paymentProvider`, `providerOrderId` or `providerPaymentId`, or an event has a `refundId` or no `bookingId`, the older schema no longer accepts the data. Undo this behaviour with a new commit that keeps the schema fields, never by redeploying the older version.
