# Payment links

Finance staff can make a Cashfree payment link for part or all of what a CRM invoice still owes. Cashfree texts or emails it to the customer, or staff copy it. The money is added to the invoice when Cashfree's signed notification arrives, and never from anything a browser or a status check says.

A customer can also open a link for their own invoice, from their account: see [Customer payments](CUSTOMER_PAYMENTS.md). Such a link is in the same list, made by "<name> (customer)", and follows the money rules below.

| Part | Where |
| --- | --- |
| What staff see in the invoice | `src/components/portal/paymentLinks/**`, `src/lib/portal/paymentLinkPresentation.ts` |
| Routes staff use | `src/app/api/portal/payment-links/**`, `src/lib/paymentLinks/gateway.ts` |
| Asking Cashfree for a link, for staff and customers | `src/lib/paymentLinks/linkAtCashfree.ts` |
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
| Not confirmed | Click **Check status** before you make another. Cashfree may have made and sent it |
| Expired, not checked | Click **Check status**. The customer may have paid just before the link ended, so no new link can be made until then |
| Expired, not closed | Click **Cancel link**. It was checked after its end, and Cashfree had not closed it. Until it is closed, its amount cannot be asked for again |
| Paid, not added yet | Nothing. A check found it paid, and the money is added when Cashfree's payment notice arrives |
| Not known to Cashfree | Do not send it again. Click **Check status** once more after it expires, and it is closed here |
| Paid in USD, or whichever currency it was | The link did not add it to the invoice. Refund it in Cashfree and send a new link, or add its value in rupees to Received. When Received is above 0 and not exactly what the links brought in rupees, staff may have added it already, and the row says to look at that first |
| Paid, Part refunded, Refunded | Nothing. The invoice is already changed |
| Expired, Cancelled | Make a new link if the customer still has to pay |
| Not created | The customer got nothing. Make a new link |

Amber means that a person has to do something now. All dates and times are in India time. **Paid, not added yet** and **Not known to Cashfree** show only after a check, until the panel is closed.

- Payments in rupees are added to the invoice automatically. **Do not add them to Received yourself**, or they count twice. Add only a payment in another currency, at its value in rupees.
- Once money came in on a link, its row no longer says how it was sent or until when it was open.
- If making a link says that no answer came, that Cashfree is busy or that the link could not be saved here, press the button again in the same form. It will not make a second link. Closed the form already? Click **Check status** on the link instead.
- Noticed a wrong phone number or email after such a message? The first link may already have gone there. If you correct it and press again, the form refuses once and says so. Click **Check status** on the first link, and **Cancel link** if that person should not use it. Then press the button again for a new link.
- If Cashfree does not accept the phone, the email, the amount or this site's settings, the form says so. If it can also say that no earlier try made a link, correct the details and press the button again. If not, the form asks for **Check status** on the link first.
- When you save a new Expected or Received amount, a link that asks for more than the invoice still owes is closed at Cashfree automatically, and a message says so. If the message says that Cashfree did not confirm it, click **Cancel link**.
- If the invoice is settled, or owes less than its open links still ask for, an amber line asks you to click **Cancel link**, so the customer does not pay twice or too much.
- If a cancel gets no answer, click **Cancel link** again. Repeating it does no harm.
- If a check says that the customer paid but the money is not on the invoice yet, wait for it. After an hour, ask an Admin to follow [When a payment notice is lost](#when-a-payment-notice-is-lost).
- A link made by "<name> (customer)" is a payment page the customer opened. It asks for everything the invoice still owes, for 24 hours. To send a link of your own in that time, click **Cancel link** on it first. When you add a bank transfer to Received, it is closed automatically.
- No **New link** button? The invoice may be settled, open links may already ask for the whole balance, an expired link may need its check first, or new links may be switched off. The section says which. An Admin turns them on in **Settings**, under **Live feature controls**, at **Cashfree payment links**.

## Making a link

1. The route checks the request, the settings and the sign-in, then calls `prepare`.
2. `prepare` needs `manage:finance` and a Job Card the person may change, like every invoice edit. The amount is at least INR 1 and at most the invoice's balance less its other `creating` and `active` links, also those past their time. If one of them has not been checked since its time ended, `prepare` asks for that first, because it may have been paid just before. The link lasts 1 to 30 days. It stores the row as `creating`, with our own link id (`cit_...`) and an idempotency key, before Cashfree hears of it.
3. The route asks Cashfree for the link and records its address, which makes it `active`.

The same `clientRequestId` always gives the same row, link id and idempotency key. So a request that broke off can be sent again without making a second link. If any other detail comes with the same id, it is refused, and staff are told that the first link may already have gone to the earlier phone number or email.

To compare the phone and email without keeping them, the row holds `recipientDigest`: an HMAC-SHA256 of the request id, full phone and full email, made in `prepare` under a key derived from `PAYMENT_MUTATION_SECRET` (`convex/crm/lib/paymentLinkRecipient.ts`). A plain hash of a phone number could be undone by trying every number. Cashfree's own reply is not used for this, because a link that is already `active` is given back without asking Cashfree. A row without a digest, or one from before that secret was changed, counts as another request and is refused, never reported as sent.

A refusal after which that id can never make a link carries `newRequest: true` (`src/lib/paymentLinks/contracts.ts`), and the form then takes a new id. Every other failure keeps the id. Cashfree being busy (429) is one of those: the row stays `creating`, and the same request can be sent again. That try made nothing, so it is taken off `createAttempts`.

Ten bare digits starting with 6 to 9 are read as an Indian mobile number. Any other number needs its country code. The full phone and email go to Cashfree only. We keep the last four digits and a hint such as `a•••@example.com`.

### When Cashfree does not answer

The row stays `creating`, and it counts as open. The route first looks the link up by our id. If that brings no answer, staff press the button again or **Check status**, which looks again:

| Cashfree says | Result |
| --- | --- |
| It has the link | The address is recorded and the link is `active`, `cancelled` or `expired` |
| It has no such link, and the last attempt was over two minutes ago, or it was too busy for every attempt | `failed` |
| It has no such link, sooner than that | Still `creating`, because the request may be on its way |
| It has no such link, but the link was `active` | Still `active` until it expires, because it may sit in another Cashfree account where the customer can pay it. After that, `expired` |
| Nothing | Nothing changes |

When Cashfree refuses the details or our settings, what counts is whether an earlier attempt may have worked:

| Earlier attempts | Result |
| --- | --- |
| None, or Cashfree was too busy for all of them | `failed`, and staff are told the refusal |
| One had no answer, and Cashfree says it has no such link | The same. Every attempt is one request with one idempotency key, so the refusal is for all of them |
| One had no answer, and Cashfree has the link | That link is used |
| One had no answer, and Cashfree does not say | Still `creating`. Staff are told the refusal, and to click **Check status** |

A `failed` link is never sent again; staff start a new one. If Cashfree turns out to have it after all, that wins.

If Cashfree made or cancelled a link and our own write then fails, the answer says that the link may exist or may be cancelled, and to use **Check status** or press **Cancel link** again. The server logs the operation, our link id and the error's name, and nothing else.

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

Only an `active` link can be cancelled. The activity log says that a link was cancelled only when it was, once, and not when a payment got there first. If the answer to a cancel was lost, the press that finds the link cancelled is the one in the log. Check and cancel work while the switch below is off, so links already sent can be looked after.

## Money

Amounts are whole paise. Each notification is stored once in `paymentLinkFacts`, keyed by payment, by link and order, by refund, or by link and state. After each one, the link is worked out again from all its facts, so repeats and order make no difference.

For each Cashfree order of a link:

- **A payment notification exists:** add up the payments, each less the refunds that name it and never below 0. Then take off the order's refunds that name no payment.
- **Only the link's own notification exists:** its order amount less the refunds staff made on that order. An automatic refund is not taken off, because it returns an extra payment this figure never held.
- **Both exist:** the payment notifications replace the link's figure, in whatever currency they are.

A refund that arrives before its payment waits and is counted when the payment comes. If two link ids name one order, the one that is ours owns it, and the server logs the ids. A notification for a link or order we do not know is kept and credited to nobody. If a later one ties it to a link, it counts from then on. 

### A payment in another currency

Links are asked for in rupees, like the invoice. A payment in another currency is never counted as rupees: not on the invoice, not as paid on the link, and in no total.

- Only the payment's notification names the currency. The link's own does not, so when it comes first its amount is on the invoice at once, as for every payment. When the payment's notification then says another currency, the amount comes off again in the same transaction, the activity log says why, and the link goes back to where it stood before (`statusBeforeMoney`). Money from other links stays, and so does what staff added on top. If staff had already corrected the received amount because of these dollars, the amount comes off their figure as well (825 becomes 726): nothing on record tells such a correction from another edit. So look at Received before you act.
- **Not covered:** if the payment's notification never comes, nothing here names the currency, and the link's amount stands as rupees.
- The link keeps what was paid and what is left of it in `paidInOtherCurrency`. It does not count as open any more, so staff can make a new link. The customer is asked to contact us and not to pay again.
- Payment review shows it once, as [Not in rupees](PAYMENT_REVIEW.md#what-is-on-it), until it is refunded or marked.
- Invoices from before this rule are not repaired. Payment review shows them as **Other currency added as rupees**. Staff correct the received amount by hand and mark the row, or refund the payment in Cashfree, never both: the refund's notification is new and takes the wrong amount off automatically, also after a correction by hand. So does the first notification of another payment on the link in another currency. A notification that only comes again changes nothing, also when it now names the link, and neither does one about rupees, or **Check status**.

### The invoice

The invoice's received amount moves by exactly the change in the link's money, in the same transaction, with the same balance, status and metric code as a staff edit. The activity log names Cashfree and the amount.

Staff can still edit the received amount by hand. Their figure stands, and the next payment or refund is added to or taken off it. So staff should **not** also add a link payment in rupees by hand: the notification would add it again.

A refund never takes the received amount below 0. That happens only when staff had already lowered it. The part that did not fit is kept on the link as `unappliedRefundMinor`, and the activity log asks for the invoice to be checked. It is not held against later payments.

Check never changes money. If Cashfree reports more paid than is recorded here, staff are told so.

### When a payment notice is lost

Cashfree sends a notice again up to three times, after 2, 10 and 30 minutes. If **Check status** still says after an hour that a payment is not recorded, an Admin does this:

1. In Cashfree's Merchant Dashboard, open **Developers > Webhooks**, then **Logs**, and find the notice for that payment.
2. Read why it failed. If this site refused it, fix that first: the address must be `https://<site>/api/webhooks/cashfree`, and `CASHFREE_CLIENT_SECRET` must belong to the same Cashfree account.
3. Send the notice again with **Batch Resend** on the same page. The money is then added to the invoice automatically. Sending it twice does no harm.
4. If the dashboard does not offer that notice, ask Cashfree's support to send it again.

These menu names are from [Cashfree's guide](https://www.cashfree.com/docs/api-reference/webhooks/reliability-and-operations), which does not say whether payment link notices are included. Try it once in the test mode.

Never add the amount by hand. The notice may still arrive, and the money would then count twice.

## Deleting and keeping

An invoice, and its Job Card, cannot be deleted while Citius holds money that was paid on one of its links in another currency. Once all of that is refunded, that link no longer holds it back. They also cannot be deleted while a link is `creating` or `active`, or ever once a payment was recorded on one, even if it was refunded. If an invoice's links were all closed unpaid, it can go. Money that still arrives for such a link stays on the link's row, and the server logs an error.

Links are kept eight years, with their invoice. An invoice stays while any of its links changed within that time. The notifications go with the link. Those for links we do not know go on their own date (`convex/crm/retention/financialRecords.ts`).

## Setting it up

Try it first with Cashfree's test mode on a deployment that is not Production, with its own database. Test money changes the invoice it is made for like real money does, and a link does not record which mode made it.

1. On that deployment's Next server, set `CASHFREE_CLIENT_ID` and `CASHFREE_CLIENT_SECRET` from Cashfree's test mode, and `CASHFREE_ENVIRONMENT` to `sandbox`. `PAYMENT_MUTATION_SECRET` must match on Next and Convex. The site's address must be `https`, because Cashfree notifies nothing else. Use its final address: a redirect can lose the notice.
2. Cashfree sends each link's notifications to `/api/webhooks/cashfree`, which every link names. Refund notifications may need that address added in Cashfree's dashboard too. Step 4 shows whether they do.
3. There, switch on **Cashfree payment links** in Live Feature Controls. It is off until an Admin does, and while it is off no link can be made.
4. On a made-up invoice, try a payment, a part refund, a full refund, a cancelled link and an expired one, and compare the invoice each time.
5. On Production, set the live keys and `CASHFREE_ENVIRONMENT` to `production`, add the address in the dashboard's live mode if step 4 needed it, then switch the control on there.

Switching the control off stops new links only. Notifications are always taken in.

## Tests

- `convex/crm/paymentLinkEvents.convex.integration.ts` sends random notifications, repeats and staff edits in random order, and compares every step with a separate calculation of the rules above.
- `convex/crm/paymentLinkCurrency.convex.integration.ts` covers payments in another currency in every order, and compares ordinary rupee payments with the rule as it was before.
- `convex/crm/paymentLinks.convex.integration.ts` covers who may make a link, its limits, broken-off requests and deleting.
- `src/components/portal/paymentLinks/PaymentLinksSection.mounted.test.jsx` covers the invoice's Payment links section, with pretend answers.
- `src/lib/paymentLinks/gateway.test.ts` covers the routes against a pretend Cashfree.
- `src/lib/paymentLinks/gateway.convex.integration.ts` covers the routes over the real Convex functions, for tries that were refused, held off or never answered.
