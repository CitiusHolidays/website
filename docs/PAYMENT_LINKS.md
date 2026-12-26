# Payment links

Finance staff can make a Cashfree payment link for part or all of what a CRM invoice still owes. Cashfree texts or emails it to the customer, or staff copy it. The money is added to the invoice when Cashfree's signed notification arrives, and never from anything a browser or a status check says.

| Part | Where |
| --- | --- |
| What staff see in the invoice | `src/components/portal/paymentLinks/**`, `src/lib/portal/paymentLinkPresentation.ts` |
| Routes staff use | `src/app/api/portal/payment-links/**`, `src/lib/paymentLinks/gateway.ts` |
| Rules for making, cancelling and checking | `convex/crm/paymentLinks.ts` |
| Notifications, one row each | `convex/crm/paymentLinkEvents.ts` |
| Working out a link's money | `convex/crm/paymentLinkLedger.ts`, `convex/crm/lib/paymentLinkMoney.ts` |
| Changing the invoice | `applyPaymentLinkMoney` in `convex/crm/invoiceCommands.ts` |

## Sending a payment link

For staff who may change invoices in Finance.

1. Open **Finance** and click the invoice.
2. In the panel that opens, go to **Payment links** and click **New link**.
3. Check **Amount (INR)**. It starts with what can still be asked for. Type a smaller amount to ask for part of it.
4. Choose how long the **Link stays open for**.
5. Check the **Customer name** and type their **Mobile number**.
6. Leave **Text the link** ticked to have Cashfree text it. To have it emailed too, type the **Email** and tick **Email the link**. Untick both to send it yourself.
7. Check **What the payment is for**. The customer sees it.
8. Click **Create and send link** (or **Create link** when nothing is ticked). The link appears, with **Copy link** to paste it anywhere.

The list under **Payment links** shows whether it was paid:

| It says | What to do |
| --- | --- |
| Waiting for payment | Nothing. **Copy link** to send it again, or **Cancel link** if it is no longer wanted |
| Not confirmed | Click **Check status** before you make another |
| Paid, Part refunded, Refunded | Nothing. The invoice is already changed |
| Expired, Cancelled | Make a new link if the customer still has to pay |
| Not created | The customer got nothing. Make a new link |

- Money paid on a link is added to the invoice by itself. **Do not type it in as received too**, or it counts twice.
- If making a link says that no answer came, press the button again in the same form. It will not make a second link.
- No **New link** button? The invoice may be settled, open links may already ask for the whole balance, or new links may be switched off. The section says which. An Admin turns them on in **Settings**, under **Live feature controls**, at **Cashfree payment links**.

## Making a link

1. The route checks the request, the settings and the sign-in, then calls `prepare`.
2. `prepare` needs `manage:finance` and a Job Card the person may change, like every invoice edit. The amount is at least INR 1 and at most the invoice's balance less its other open links. The link lasts 1 to 30 days. It stores the row as `creating`, with our own link id (`cit_...`) and an idempotency key, before Cashfree hears of it.
3. The route asks Cashfree for the link and records its address, which makes it `active`.

The same `clientRequestId` always gives the same row, link id and idempotency key. So a request that broke off can be sent again without making a second link. If other details come with the same id, it is refused.

Ten bare digits starting with 6 to 9 are read as an Indian mobile number. Any other number needs its country code. The full phone and email go to Cashfree only. We keep the last four digits and a hint such as `a•••@example.com`.

### When Cashfree does not answer

The row stays `creating`, and it counts as open. The route first looks the link up by our id. If that brings no answer, staff press Check, which looks again:

| Cashfree says | Result |
| --- | --- |
| It has the link | The address is recorded and the link is `active`, `cancelled` or `expired` |
| It has no such link, and the last attempt was over two minutes ago | `failed` |
| It has no such link, sooner than that | Still `creating`, because the request may be on its way |
| Nothing | Nothing changes |

Cashfree refusing the details makes the link `failed` only on the first attempt. After a repeat, the first attempt may have worked, so it is looked up. A `failed` link is never sent again; staff start a new one. If Cashfree turns out to have it after all, that wins.

## States

| Status | Meaning |
| --- | --- |
| `creating` | Written down here. Cashfree has not confirmed it |
| `active` | The customer can pay |
| `failed` | Cashfree did not make it |
| `expired`, `cancelled` | Closed, nothing recorded as paid |
| `paid` | Money was recorded, and none of it was refunded |
| `part_refunded`, `refunded` | Part or all of the recorded money went back |

News can arrive in any order. Without money, the later state in the order `creating`, `failed`, `active`, `expired`, `cancelled` stands. Once money is recorded, the money alone decides the status. A payment on a cancelled, expired or failed link still counts.

Only an `active` link can be cancelled. Check and cancel work while the switch below is off, so links already sent can be looked after.

## Money

Amounts are whole paise. Each notification is stored once in `paymentLinkFacts`, keyed by payment, by link and order, by refund, or by link and state. After each one, the link is worked out again from all its facts, so repeats and order make no difference.

For each Cashfree order of a link:

- **A payment notification exists:** add up the payments, each less the refunds that name it and never below 0. Then take off the order's refunds that name no payment.
- **Only the link's own notification exists:** its order amount less the refunds staff made on that order. An automatic refund is not taken off, because it returns an extra payment this figure never held.
- **Both exist:** the payment notifications replace the link's figure.

A refund that arrives before its payment waits and is counted when the payment comes. A notification for a link or order we do not know is kept and credited to nobody. If a later one ties it to a link, it counts from then on. A payment that is not in rupees is kept and not credited.

### The invoice

The invoice's received amount moves by exactly the change in the link's money, in the same transaction, with the same balance, status and metric code as a staff edit. The activity log names Cashfree and the amount.

Staff can still edit the received amount by hand. Their figure stands, and the next payment or refund is added to or taken off it. So staff should **not** also type in a link payment by hand: the notification would add it again.

A refund never takes the received amount below 0. That happens only when staff had already lowered it. The part that did not fit is kept on the link as `unappliedRefundMinor`, and the activity log asks for the invoice to be checked. It is not held against later payments.

Check never changes money. If Cashfree reports more paid than is recorded here, staff are told so.

## Deleting and keeping

An invoice, and its Job Card, cannot be deleted while a link is `creating` or `active`, or ever once a payment was recorded on one, even if it was refunded. If an invoice's links were all closed unpaid, it can go. Money that still arrives for such a link stays on the link's row, and the server logs an error.

Links are kept eight years, with their invoice. An invoice stays while any of its links changed within that time. The notifications go with the link. Those for links we do not know go on their own date (`convex/crm/retention/financialRecords.ts`).

## Setting it up

1. On the Next server, set `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET` and `CASHFREE_ENVIRONMENT` (`sandbox` or `production`). `PAYMENT_MUTATION_SECRET` must match on Next and Convex. The site's address must be `https`, because Cashfree notifies nothing else.
2. Cashfree sends each link's notifications to `/api/webhooks/cashfree`, which every link names. Refund notifications may need that address added in Cashfree's dashboard too. Confirm it with a sandbox refund.
3. In the sandbox, try a payment, a part refund, a full refund, a cancelled link and an expired one, and compare the invoice each time.
4. Switch on **Cashfree payment links** in Live Feature Controls. It is off until an Admin does. Switching it off stops new links only; notifications are always taken in.

## Tests

- `convex/crm/paymentLinkEvents.convex.integration.ts` sends random notifications, repeats and staff edits in random order, and compares every step with a separate calculation of the rules above.
- `convex/crm/paymentLinks.convex.integration.ts` covers who may make a link, its limits, broken-off requests and deleting.
- `src/components/portal/paymentLinks/PaymentLinksSection.mounted.test.jsx` covers the invoice's Payment links section, with pretend answers.
- `src/lib/paymentLinks/gateway.test.ts` covers the routes against a pretend Cashfree.
