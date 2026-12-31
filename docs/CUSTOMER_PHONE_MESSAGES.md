# Customer phone messages

Messages to customers' phones go through [Sent.dm](https://docs.sent.dm). The first one is the invite
to the customer app. It is built and tested against a fake Sent, and switched off. No real message
has been sent yet.

## Which channel

The phone number decides (`convex/lib/phoneNumber.ts`): WhatsApp for India and every country that
mainly uses WhatsApp, RCS for the rest (owner, 30 Dec 2026). A message names one channel and never
moves to another by itself.

- The countries are in `convex/lib/phoneCountries.ts`. To move one, change its row there and in
  `phoneCountries.fixture.csv`; a test fails when the two differ. Rows marked `low` are guesses.
- Blocked, whatever the table says: Cuba, Iran, North Korea, Syria, Venezuela, and Crimea, Donetsk and
  Luhansk by their area codes. A Ukrainian mobile does not show where its owner lives, so it is not
  blocked. The Donetsk and Luhansk landline codes also cover towns that are not under the block.
- A number without a country code, or with an unknown one, gets no message. New area codes in the US
  and Canada have to be added to the list first.

## Who gets one

Only someone who agreed to that channel. `customerPhoneConsents` keeps each agreement and stop with
when, where and which wording. No agreement means no phone message. A stop closes every channel
until the person agrees again.

No screen asks for agreement yet. Until one does, only `customerPhoneContacts:recordAgreement` and
`:recordStop` record it (internal functions, run from the Convex dashboard), and everyone else keeps
getting the email.

## What happens to an invite

1. Operations press send, as before. With phone messages on, a traveller who agreed gets the invite on
   their phone, also when they have no email. Everyone else gets the email.
2. `customerPhoneMessages` queues it without the number or the words. Right before it leaves, the
   switch, the settings, the agreement, the number and the invite are checked again.
3. It leaves once. The row's id is the idempotency key.
   - Sent says no: it ends, with Sent's code.
   - Sent is too busy (429): tried again when Sent says, four times at most.
   - No clear answer: never sent again by itself. Staff read "may have arrived".
4. Sent's reports move it forward to delivered or read, never back. A failure counts unless Sent
   reports a new try after it.
5. The invite list shows one that did not arrive under "Could not send". The next press for that
   traveller sends the email, if they have an address.

The invite list still uses its words for emails, such as "The email service did not accept it".

## The switch and the settings

The switch is **Customer phone messages** (`messages.customer_phone`) in Live Feature Controls, off by
default. The switch for invite emails still pauses all invites.

Set these on the Convex deployment. While the first three are not all there, invites go by email.

| Setting | What it is |
| --- | --- |
| `SENT_DM_API_KEY` | API key, role `developer` |
| `SENT_WEBHOOK_SECRET` | The webhook's `whsec_` secret, shown once |
| `SENT_TRIP_INVITE_TEMPLATE` | The approved template's id or slug |
| `SENT_WHATSAPP_SENDER` | Optional: the WhatsApp number to send from |
| `SENT_SANDBOX` | Optional: anything but `false` makes Sent check messages and deliver none |

## The template to submit

Category **Utility**, language English. The variable names must stay as they are
(`convex/lib/tripInviteMessage.ts` fills them).

> Hi {{first_name}}, your {{trip}} is now in the Citius Holidays app. Tap the button to open it. The
> link is only for you and works once, until {{until}}.
>
> Button: **Open your trip**, `https://<site>/app/invite#token={{invite_code}}`
>
> Footer, WhatsApp only: Reply STOP to get no more messages. (RCS adds its own STOP button.)

| Variable | Example |
| --- | --- |
| `first_name` | Asha |
| `trip` | Srinagar trip |
| `until` | 31 Dec 2026 |
| `invite_code` | 43 letters, digits, `-` and `_` |

## When the account exists

1. In Sent, create an API key and save it as `SENT_DM_API_KEY`. Do this before starting verification:
   their docs say these pages lock during the review.
2. Add a webhook to `https://<deployment>.convex.site/sent/webhook` for all `message` events and the
   `contact` events `opt_in` and `opt_out`. Save its secret as `SENT_WEBHOOK_SECRET`. Until that is
   saved the address answers 404.
3. Finish verification, connect WhatsApp, and register the RCS agent. Ask Sent whether an Indian company
   may send RCS, and to which countries.
4. Submit the template for WhatsApp and RCS. Once approved, save its id as `SENT_TRIP_INVITE_TEMPLATE`.
5. Set `SENT_SANDBOX` to `true`, switch **Customer phone messages** on, record an agreement for a
   staff member's own number, and send them an invite. The list should say it was not sent, and
   `customerPhoneMessages` should show `sandbox`. Any other code there is Sent's reason.
6. Remove `SENT_SANDBOX` and send that person another invite. As the last one did not arrive, it goes by
   email if they have an address, so use a traveller without one. Check that it arrives, that the
   button opens the trip, and that the row reaches `delivered`.
7. Reply STOP and check that `customerPhoneContacts` has `stoppedAt`.

To stop at any time, switch **Customer phone messages** off. Waiting messages are dropped, invites go by
email again, and stops and reports still count.

## Sent's Contacts

After a person's first message, Sent's Contact for them gets the channel and, after a stop, the
opt-out. It never gets a name, trip or passport detail. The message itself carries the first name, the
trip and the link.

Deleting a customer account removes our row, its agreements and its waiting messages, and asks Sent to
remove theirs, ten times over about a week. If Sent never confirms, the row in
`customerPhoneContactRemovals` gets `gaveUpAt`, and someone has to remove it in Sent's dashboard.
Retention removes a number with its traveller, unless it was used again since.

## What only a real account can show

- Whether Sent accepts these requests and signs its webhooks as its docs say.
- Whether WhatsApp approves the wording, and a button whose address has a `#` in it.
- Whether RCS works for an Indian company at all, and in which countries.
- Whether Brazil and Indonesia accept messages from a new foreign business.
- What a message costs.
