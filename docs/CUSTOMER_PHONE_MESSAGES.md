# Customer phone messages

Messages to customers' phones go through [Sent.dm](https://docs.sent.dm). There are three: the invite
to the customer app, a code that proves a phone number, and a reminder that a trip has a new day
plan. All are built and tested against a fake Sent, and switched off. No real message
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
when, where and which wording. No agreement means no phone message.

- **A yes is one traveller's**, for one channel on the number they have then. Someone who shares the
  number has to agree for themselves. So does the same person on another trip, or with a new number.
- **A stop is the number's.** It closes every channel for everyone who shares it. A person's own later
  yes opens it again for that person only. Times are compared in whole seconds, as Sent stamps them,
  and in the same second the stop wins.
- **START** as an answer counts only when one traveller alone ever agreed on that number. With several,
  nobody knows who wrote it, so staff ask and record it.

### Where people say yes

While the switch is on, there are these places, all in `convex/customerPhoneAgreements.ts`:

- **The person's own ticks**, under the phone number in their Account profile. They work on the trips
  they are a traveller on and joined through an invite, where staff hold this same number. Saving
  works without them. A ticked box names every trip whose yes counts now, and clearing it stops all of
  them. Trips on this number without a yes, such as one they joined later, stand beside an empty box of
  their own. Each names the channel of the number's country and how to stop. With another number on the
  trip, the page says so, offers no tick and changes nothing.
- **Clearing the tick also ends their day plan reminders** to this number. The words by the tick say so
  before and after, and that ticking again leaves the reminders off. The switch under Journeys follows
  without a reload.
- **Another number saved in the profile**, or none, ends the yes on the old number at once. The page
  says so before and after saving. The new number needs its own yes.
- **Staff**, in **Phone messages** in a traveller's side panel, for someone who told them. They read out
  the question shown there and record who said yes, how, and when, down to the minute. **Withdraw**
  records a stop. It needs the permission to change travellers.

**A first invite can go by phone only when staff recorded the yes.** A customer is tied to their
traveller only once they joined the trip in the app, and invites skip people who have. Their own tick
counts for an invite after their access was ended, and for later kinds of message.

**A choice counts for the exact number it was made for.** The tick and the staff form send that whole
number with it. If another one is saved by then, also one that ends in the same digits, nothing is
recorded and the person is told to look again. Staff who may record get the whole number for this,
which the traveller's record already shows them; others get its last four digits.

Each yes keeps the version of the words shown (`convex/lib/phoneMessageWording.ts`). To change the
words, raise the version; a yes to words no longer shown is refused. `agreedAt` is when the person said
yes, in milliseconds. A time in the future is refused, and so is one from before a stop. A minor
cannot agree. `place` says where: `account_profile`, `phone_reply`, or `staff_phone_call`,
`staff_in_person`, `staff_message`, `staff_email`.

## What happens to an invite

1. Operations press send, as before. With phone messages on, a traveller who agreed gets the invite on
   their phone, also when they have no email. Everyone else gets the email.
2. `customerPhoneMessages` queues it without the number or the words. Right before it leaves, the
   switch, the settings, the agreement, the number and the invite are checked again.
3. It leaves once. The row's id is the idempotency key.
   - Sent says no: it ends, with Sent's code.
   - Sent is too busy (429): tried again after the 1 to 300 seconds Sent names, three times at most in
     all, and only if the message still says the same. With no delay, or a longer one, it ends.
   - No clear answer: never sent again by itself. Staff read "may have arrived".
4. Sent's reports move it forward to delivered or read, never back. A failure counts unless Sent
   reports a new try after it.
   A refusal because of a stop that the person has already ended is not taken for a new stop.
5. The invite list shows one that did not arrive under "Could not send". The next press for that
   traveller sends the email, if they have an address.

The invite list still uses its words for emails, such as "The email service did not accept it".

## Trip reminders and the code

In the Travel Account a customer can ask, for each confirmed trip, to be told when its day plan is
published or changed (`convex/customerTripReminders.ts`). Bookings made on the site have no such
moment, so they have no reminder.

1. **The number is proved first.** The customer types it with its country code and gets six digits on
   it. The code lasts ten minutes, five wrong tries end it, and a newer one ends the older. It is
   worked out from its row's id and `BETTER_AUTH_SECRET`, and only a digest is stored. Three codes a
   day may go to one number, five from one account, and 200 in all.
2. **A yes is for one trip, one channel and one number**, and is kept in `customerPhoneConsents` with
   its wording. Proving another number switches every reminder off. The numbers proved before stay on
   record (`customerVerifiedPhones.replacedAt`) until the account is deleted, which removes them all.
3. **Publishing the trip's own plan** queues one message per reminder and plan, however often the job
   runs. A Travel Batch's own plan is not in the Account, so nobody is told of it. Within six hours of
   the last message about that trip a new one waits, and then only the newest plan's leaves. If the
   customer switches the reminder on for another number meanwhile, it leaves for that one instead.
4. Right before it leaves, these are checked again: both switches, the settings, the reminder, the
   proved number, a stop, the customer's access to the trip, that the trip is not over (its last day in
   India), and that no newer plan is out.
5. **Off always works**, also while the switches are off, without access to the trip, or before Sent
   is set up. A STOP from the phone shows as off. The customer's own later yes opens it again.

A code cannot go to a number that has a stop, because whoever asks has not shown that it is theirs.
A number that nobody proved is forgotten a day after its code, and one refused by the day's limit is
not written down. Two people can share a number, each with an account or as a traveller who said yes on
it: deleting an account takes only its own proof, agreements and messages. The number, with any stop,
goes with the last of them. START does not count on a number that
an Account agreed for; the reminder is switched on again in the Account.

## When a traveller is deleted

Deleting a traveller, alone, among several, with their Job Card or by taking back the passport that made
them, goes through `forgetTravellerPhones`. Their agreements go and their waiting messages are dropped. The
number goes too, unless somebody else agreed on it or an account proved it.

**A STOP stays with the number** (owner, 1 Jan 2027). `customerPhoneStops` keeps when it was said and a
keyed hash of the number, and no name, traveller, trip, message or readable number. Whoever adds the number
again, however it is written, finds it stopped until a person says yes later. Then the stop moves to the
number's own row. A STOP that arrives for a number we hold nothing for is kept the same way.

- The hash uses `ENCRYPTION_KEY`, as the one of passport numbers does. Without the key, a traveller whose
  number said STOP is not deleted, a Job Card's deletion shows as failed with its travellers still there,
  and a number without a row of its own cannot be checked or opened once any stop is kept.
- With another key the kept stops are never found again. Nobody is messaged because of it, since every
  message needs a yes of its own, but a yes from before the STOP would no longer be refused.
- Code from before this table runs on these rows, and does not know them. There, too, a deleted traveller's
  number gets no message without a new yes. It reads "no agreement" instead of "stopped", and a yes dated
  before the STOP would count.

Deleting an account, and retention, still let the STOP go with the number.

## The switches and the settings

The switch is **Customer phone messages** (`messages.customer_phone`) in Live Feature Controls, off by
default. The switch for invite emails still pauses all invites. **Trip reminders by phone**
(`messages.trip_reminders`), also off by default, lets reminders and codes out and needs the first one.

Set these on the Convex deployment. While the first three are not all there, invites go by email.

| Setting | What it is |
| --- | --- |
| `SENT_DM_API_KEY` | API key, role `developer` |
| `SENT_WEBHOOK_SECRET` | The webhook's `whsec_` secret, shown once |
| `SENT_TRIP_INVITE_TEMPLATE` | The approved template's id or slug |
| `SENT_PHONE_CODE_TEMPLATE` | The same for the code. Without it nobody can prove a number |
| `SENT_DAY_PLAN_TEMPLATE` | The same for the day plan reminder. Without it none can be switched on |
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

### The code

Category **Authentication**, language English. WhatsApp fixes the words of these, and only the code is
filled in (`convex/lib/customerPhoneCode.ts`). For RCS, submit the same words as Utility.

> {{code}} is your Citius Holidays code. It works for 10 minutes. Do not share it.

| Variable | Example |
| --- | --- |
| `code` | 402913 |

### The day plan reminder

Category **Utility**, language English.

> Hi {{first_name}}, there is a new day plan for your {{trip}}. You can read it in your Citius Travel
> Account.
>
> Button: **Open your account**, `https://<site>/account`
>
> Footer, WhatsApp only: Reply STOP to get no more messages.

| Variable | Example |
| --- | --- |
| `first_name` | Asha |
| `trip` | Srinagar trip |

## When the account exists

1. In Sent, create an API key and save it as `SENT_DM_API_KEY`. Do this before starting verification:
   their docs say these pages lock during the review.
2. Add a webhook to `https://<deployment>.convex.site/sent/webhook` for all `message` events and the
   `contact` events `opt_in` and `opt_out`. Save its secret as `SENT_WEBHOOK_SECRET`. Until that is
   saved the address answers 404.
3. Finish verification, connect WhatsApp, and register the RCS agent. Ask Sent whether an Indian company
   may send RCS, and to which countries.
4. Submit the template for WhatsApp and RCS. Once approved, save its id as `SENT_TRIP_INVITE_TEMPLATE`.
5. Set `SENT_SANDBOX` to `true`, switch **Customer phone messages** on, record a yes for a
   traveller with a staff member's own number, and send them an invite. The list should say it was not sent, and
   `customerPhoneMessages` should show `sandbox`. Any other code there is Sent's reason.
6. Remove `SENT_SANDBOX` and send that person another invite. As the last one did not arrive, it goes by
   email if they have an address, so use a traveller without one. Check that it arrives, that the
   button opens the trip, and that the row reaches `delivered`.
7. Reply STOP and check that `customerPhoneContacts` has `stoppedAt`.

To stop at any time, switch **Customer phone messages** off. Waiting messages are dropped, invites go by
email again, and stops and reports still count.

### Going back to the old code

Switching off is enough, and needs no deploy. Old code cannot run as it was once these exist:

- An invite sent by RCS has `channel: "rcs"`. The old schema refuses that value, so the deploy fails.
  Keep `v.literal("rcs")` on `customerTripInvites.channel` in `convex/schema.ts`, and in the `channel`
  that `customerTripInvites:listForJobCard` returns, or the invite list fails to open.
- Once the switch was changed or initialised, its history holds `messages.customer_phone`. Keep that key
  in `convex/crm/lib/operationalControls.ts` and `operationalControlViewModel.ts`, or the settings page
  can fail to load.

Do not rewrite the `rcs` rows to fit the old code: they say how each link went out. The
`customerPhone*` tables can stay. Without this code nobody handles stops, so switch the webhook off in
Sent, and before switching on again compare the stops with Sent's Contacts.

## Sent's Contacts

After a person's first message, Sent's Contact for them gets the channel and, after a stop, the
opt-out. It never gets a name, trip or passport detail. The message itself carries the first name, the
trip and the link.

Deleting a customer account removes our row, its agreements and its waiting messages, and asks Sent to
remove theirs, ten times over about a week. The number stays in `customerPhoneContactRemovals` until
Sent has, because only the number finds the right contact for sure. If Sent never confirms, the number
goes, the row gets `gaveUpAt` with Sent's own id, and someone has to remove it in Sent's dashboard.
Retention removes a number with its traveller, unless it was used again since.

A contact is looked up by its number each time, so one that Sent lost is found or made again. When Sent
does not take a change after five tries over about 13 hours, `customerPhoneContacts` gets
`syncGaveUpAt` and the log has `customer_phone_contact_sync_gave_up` with the row's id. Our own checks
keep the stop in force meanwhile. If someone stopped, deleted their account and agrees anew before Sent
removed the old contact, Sent can still refuse them: that counts as a stop, and they have to agree once
more.

## What only a real account can show

- Whether Sent accepts these requests and signs its webhooks as its docs say.
- Whether WhatsApp approves the wording, and a button whose address has a `#` in it.
- Whether RCS works for an Indian company at all, and in which countries.
- Whether Brazil and Indonesia accept messages from a new foreign business.
- What a message costs.
