# Customer payments

A customer who organizes a trip can see its invoices and pay what is due, on the website and in the app. The price is the one agreed on the invoice. No amount ever comes from the browser or the app, and nothing here has a list price.

It is off until an Admin switches on **Customers paying invoices** in Live Feature Controls (`payments.customer_invoice_payments`). With it off, the Account shows no way in and the page is not there.

| Part | Where |
| --- | --- |
| The page and its words | `src/app/(authenticated)/account/payments/`, `src/components/account/payments/` |
| Who may see and pay, and what is asked for | `convex/customerPayments.ts` |
| The two routes | `src/app/api/account/invoice-payments/**`, `src/lib/paymentLinks/customerGateway.ts` |
| Codes and their words | `convex/lib/customerPaymentCodes.ts` |
| The money, shared with staff links | [Payment links](PAYMENT_LINKS.md) |

## Who

Only a person whose Journey Entitlement for the trip says `organizer`. A traveller on the same trip, another client, and a journey, invoice or payment that does not exist all get exactly the same answer. A draft invoice counts as one that does not exist, and so does every invoice of a trip that staff took away from this person, whichever grant they still hold ([ADR 0020](adr/0020-customer-app-trip-invites.md)). A Cashfree page they opened before stays open until its end or until staff click **Cancel link**.

## The flow

1. Read the invoices of a journey with `customerPayments:listMyInvoices`.
2. When the customer presses Pay, make a UUID and keep it for that press. `POST /api/account/invoice-payments` with it.
3. Open `payment.openUrl`: in the same browser tab on the website, in the app's browser in the app. It is Cashfree's own page and needs no SDK.
4. Cashfree sends the browser to `https://<our site>/account/payments?payment=<paymentId>` afterwards. That address carries no result. A link that staff made has no such address, so the customer stays on Cashfree's page.
5. Ask `GET /api/account/invoice-payments/<paymentId>` what became of it, and show `message`. While `state` is `waiting` or `processing`, ask again every few seconds for a minute, then leave a button. The app asks when its browser closes.

Never show "paid" because the browser came back. Only `state` says so.

## The page

`/account/payments`, from **Invoices and payments** on the trip in the Account.

- `?trip=<key>` is one trip, by the same key as its address in the Account (`src/lib/account/accountAddress.js`), never the journey's id. `?payment=<paymentId>` is the trip of that payment with its invoice on top. Without either it is the only trip, or a choice of them.
- `customerPayments:listMyJourneys` gives the trips the caller may see invoices of, with `journeyId` for the other calls. It is empty for everyone else and while the switch is off.
- Anyone but the organizer gets the words and title of an address that does not exist, the same for a real trip or payment and a made-up one. Next.js sends the status before it knows, so it is 200 where a made-up address has 404. That shows that the page exists, which is no secret, and nothing about a trip.
- Every press asks the server for the page, with the sum on the screen, and the browser leaves only when both agree. The sum on the screen is the one shown when the answer comes, not the one at the press. If the server names another sum, the customer sees it, and the next press asks again. No page is held for later: when the invoice's sums change, during the press or after, the offer goes and one line says that the amount changed and to press again. That line stays away when the change is the customer's own payment coming in.
- The invoices are always those of the trip in the address, as the server gave them last. Another trip's, or those from before a switch-off, never stand in while an answer is on its way.
- A page that the browser restores after Back drops its old news and asks what became of the payment.
- News comes from the status route alone: at once, every four seconds for a minute, then with **Check again**, also when a check never got an answer. Money that comes in on the invoice starts another minute, so a payment that turns up late replaces "Not paid". If the check gets no answer, the page says so and shows neither "paid" nor Pay.
- After `payment_unconfirmed` the button waits two minutes. `phone_required` asks for the number in place and goes on.
- With the switch off, the address of an earlier payment still says what became of it, without Pay.

## Signing in

| From | How |
| --- | --- |
| Website | The session cookie. The request must come from our own site |
| App | `Authorization: Bearer <Convex token>`, the token the app already uses for Convex. On `signed_out`, fetch a new one and send the same request again |

The two reads in Convex take the caller's Convex sign-in, like every other customer query.

## Reading what is due

`customerPayments:listMyInvoices({ journeyId, referenceNow })`

- `journeyId`: the `confirmedOfferId` of an Account trip packet, or the `tripId` of the app.
- `referenceNow`: the time now in milliseconds.
- Answers `null` for everyone but the organizer, and while the switch is off. Answers `[]` when there is no invoice yet.

```json
[
  {
    "id": "…",
    "invoiceNumber": "INV-1",
    "currency": "INR",
    "totalMinor": 25000000,
    "receivedMinor": 10000000,
    "dueMinor": 15000000,
    "dueDate": "2027-01-15",
    "openPayments": [
      {
        "paymentId": "…",
        "amountMinor": 5000000,
        "expiresAt": "2027-01-02T06:00:00.000Z",
        "madeBy": "citius",
        "url": "https://…"
      }
    ]
  }
]
```

Every amount is whole paise: `15000000` is INR 1,50,000. `dueDate` is a day or `null`. `madeBy` is `citius` for a link staff sent and `customer` for a page the customer opened. `openPayments` holds only pages that can be paid now, oldest first. It is empty when the open links together ask for more than is due. Use Pay instead of opening them directly: it asks Cashfree first whether the page was paid already.

## Paying

`POST /api/account/invoice-payments`

```json
{ "invoiceId": "…", "requestId": "3f0e9c1e-5b7a-4f43-9f0b-0f6a7c1d2e3f" }
```

```json
{
  "payment": {
    "paymentId": "…",
    "amountMinor": 15000000,
    "currency": "INR",
    "expiresAt": "2027-01-01T06:00:00.000Z",
    "madeBy": "customer",
    "openUrl": "https://…",
    "state": "waiting"
  }
}
```

Which page it is:

1. A page for this invoice that is already open. That can be a link staff sent for part of the money. Show `amountMinor` before opening it.
2. Otherwise a new page for everything that is due. It is never made while another one could still be paid.

One rule holds for both (`asksTooMuch` in `convex/customerPayments.ts`): all open links of the invoice together, with this page, ask for no more than is due. Before any page is given, Cashfree is asked about every other open link. If one was paid and its notice is still on the way, the answer is `payment_processing`. If one cannot be settled, it is `payment_unconfirmed`. If links from staff together ask for too much, it is `link_out_of_date`, also when each of them alone would fit.

After a part payment, press Pay again for the rest. While a staff link for a part is open, the customer gets that one, and staff can ask for no more than the rest.

**The same `requestId` is safe to send again** after any failure, a lost answer or a double press: it gives the same page. Two tabs with two ids get the same page too. Make a new id only when the customer presses Pay anew, or when the code is `request_used`.

A page the customer opened stays open for 24 hours. PROVISIONAL: `CUSTOMER_LINK_MS` in `convex/customerPayments.ts`.

### When staff type in money by hand

Pages that ask for too much after that are ended at Cashfree, so that nobody can pay the old amount:

| When | What ends |
| --- | --- |
| **Staff save a new Expected or Received amount** in the workspace | At once, right after the save (`POST /api/portal/payment-links/outdated`): every link that alone asks for more than is due now, from staff too, and the customer's own page when all open links together do |
| **The customer presses Pay**, or their screen asks what became of a page | The customer's own page, as before. A new page is given only once the old one is closed |

**A change while Cashfree is still making the page** comes before there is anything to end. So the moment a page is written down, Convex says whether the open links ask for too much by now (`crm/paymentLinks:recordCreated`, `tooMuch`). If they do, the route closes the page and gives it to nobody: the customer presses again, and staff read that their link was closed because the invoice changed. The same is asked before a page that was open already is given again. A change after that moment finds the page at Cashfree and ends it as above.

Staff read what happened. A page that was paid first is told as paid, and its notice adds the money. If Cashfree does not confirm, the page **can still be paid**: a customer's own up to 24 hours after they opened it, a link from staff up to 30 days. Staff then read that they have to click **Cancel link**, the amber line on the invoice stays, and the customer's page is tried again the next time we hear from them.

What is left open on purpose: links from staff that fit one by one but not together. Nobody but staff knows which one to keep, so the amber line asks them to cancel one. The customer gets none of them meanwhile.

The save itself does not wait for Cashfree. A change that reaches an invoice in another way than the workspace's form closes nothing by itself; today there is none.

## What became of it

`GET /api/account/invoice-payments/<paymentId>`

```json
{
  "payment": {
    "paymentId": "…",
    "invoiceId": "…",
    "journeyId": "…",
    "amountMinor": 15000000,
    "currency": "INR",
    "expiresAt": "2027-01-01T06:00:00.000Z",
    "madeBy": "customer",
    "openUrl": null,
    "state": "paid",
    "paidMinor": 15000000,
    "refundedMinor": 0,
    "refundPendingMinor": 0,
    "message": "We have received your payment."
  }
}
```

| `state` | When | What the customer is told |
| --- | --- | --- |
| `waiting` | No payment is known. `openUrl` is set only while the page may be paid: not once Cashfree has closed it, and not when the open links ask for more than is due | We have not received your payment yet. If you have just paid, please wait a few minutes before you try again. |
| `processing` | Cashfree has the payment, but its signed notice has not come, so the invoice has not moved yet | Your payment has gone through and is being added to your invoice. Please do not pay again. |
| `paid` | The money is on the invoice | We have received your payment. |
| `paid`, `refundPendingMinor` above 0 | A refund was started and has not gone through | We have received your payment. A refund has been started, but the money has not been returned yet. |
| `part_refunded` | Cashfree says part of it went back | We have received your payment, and part of it has been refunded. |
| `refunded` | Cashfree says all of it went back | Your payment has been refunded. |
| `failed` | The page closed unpaid: it ran out, was cancelled or was never made, by our record or by what Cashfree says now | No payment was received, and this payment page is closed. |

`paid`, `part_refunded` and `refunded` come only from our own record, which only Cashfree's signed notices change. `processing` and `refundPendingMinor` are what Cashfree answers at that moment. If it says that a page is closed, that is written down and the state is `failed`, also when its notice was lost. If it does not answer, the record stands alone.

A try that the bank declines does not end the payment: the page stays open for another, so the state stays `waiting`. A refund that fails leaves the state as it was.

`customerPayments:getMyPayment({ paymentId, referenceNow })` gives the same record without asking Cashfree, for a screen that updates by itself. It has no `processing`, `refundPendingMinor` or `message`, and answers `null` where the route says `not_found`.

This works while the switch is off too, for payments already under way.

## Refusals

Every refusal is `{ "code": "…", "error": "words for the customer" }`. Branch on `code`: its meaning never changes, the words may. `paymentId` comes with `already_paid` and `payment_processing`, to ask what became of it.

| Code | Status | Meaning | What to do |
| --- | --- | --- | --- |
| `signed_out` | 401 | No session, or an expired token | Sign in, or fetch a new token, and send it again |
| `origin_not_allowed` | 403 | A cookie request from another site | Nothing: it is not our page |
| `not_found` | 404 | No such invoice or payment for this person | Go back to the trip |
| `invalid_request` | 400 | `invoiceId` or a UUID `requestId` is missing | Fix the caller |
| `phone_required` | 400 | The profile has no phone number with a country code. Cashfree needs one | Ask for it, save the profile, send the same id again |
| `nothing_due` | 409 | The invoice is settled | Read the invoices again |
| `already_paid` | 409 | The page of this `requestId` was paid | Show that payment |
| `payment_processing` | 409 | A payment for this invoice went through, and its notice is on the way | Show that payment. Do not offer to pay |
| `payment_unconfirmed` | 409 | An earlier page may or may not exist | Send the same id again in two minutes |
| `request_used` | 409 | The page of this `requestId` is closed | Offer Pay again, with a new id |
| `link_out_of_date` | 409 | Open staff links together ask for more than is due, or Cashfree does not know it, or an earlier page was paid in another currency. Staff have to cancel it | Ask the customer to contact us |
| `too_many_tries` | 429 | Five refused pages in a day, or 60 links on the invoice | Ask the customer to contact us |
| `provider_refused` | 502 | Cashfree does not accept the details or the amount | Ask the customer to contact us |
| `provider_unavailable` | 503 | Cashfree is busy or did not answer. The customer was given no page, so nothing was charged | Send the same id again |
| `payments_off` | 503 | Switched off, or a setting is missing | Hide Pay |
| `unavailable` | 503 | Something on our side | Send the same id again shortly |

## Why it is charged once

- The link is written down before Cashfree hears of it, under our own link id and one idempotency key. Every retry sends the same request.
- A new page is made only when no other link of the invoice is open. All of this is decided in one Convex transaction, so two requests at the same moment cannot both make one, and neither can staff and customer.
- Before an earlier link is replaced or handed out again, Cashfree is asked about it. If it was paid, the answer is `payment_processing`, also after its end and however late the notice is.
- The invoice moves only by signed notices, each stored once ([Money](PAYMENT_LINKS.md#money)).

What this cannot rule out:

- a customer pays a page in the moments before staff's change has closed it, or later when Cashfree did not confirm the closing ([above](#when-staff-type-in-money-by-hand));
- a bank completes a payment that was still pending when its page was closed or ran out.

The invoice then shows more received than expected: Finance shows "INR 500 over" as its balance in the list and **Overpaid** with the amount in its side panel. Nothing is stopped or sent, and staff refund the difference.

## Setting it up

The same settings and Cashfree set-up as [payment links](PAYMENT_LINKS.md#setting-it-up). `bun run env:preflight` names a missing setting. The path of the page is `RETURN_PATH` in `src/lib/paymentLinks/customerGateway.ts`.

### Going back

Once a customer has opened a page, never go back by redeploying an older version. The older schema refuses a `paymentLinks` row that holds `customerEntitlementId`, whatever the switch says. Undo this with a new commit that keeps that schema field. To stop customer payments, switch the control off; that needs no deploy.

### What only the test mode can show

Only Cashfree's test mode can show:

- whether a link accepts `return_url` on a customer's phone and in the app's browser as its docs say;
- the largest amount a link takes on this account, since many invoices are above the usual UPI limit;
- whether cancelling a link stops a payment that is already under way at the bank;
- how soon `GET /links/<id>` says `PAID` after a payment;
- what `/orders/<id>/refunds` answers for an order without refunds. Anything but a list is read as "nothing known", never as a refund;
- how Convex words its refusal of an expired app token. The three codes in `TOKEN_REFUSED` are read as `signed_out`; any other wording would give `unavailable`.

## Tests

- `src/lib/paymentLinks/customerGateway.convex.integration.ts` drives the customer, staff and webhook routes over the real Convex functions against a pretend Cashfree that loses, repeats, delays and reorders, also in 240 random orders checked against a separate recount.
- `src/components/account/payments/*.test.*` keeps "Paid" to what the server says, one id for each press, and words for every code.
- `src/lib/paymentLinks/customerPaymentCodes.test.ts` keeps this page's list of codes complete.
