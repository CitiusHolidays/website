# ADR 0020: Customer app trip invites and the traveller's own trip view

- Status: Proposed (owner and director decisions of 6-7 Nov 2026)
- Scope: the Citius customer app (`CitiusHolidays/app`, `apps/customer`), its sign-in, and the
  staff invite panel on the Job Card

## Context

A Journey Entitlement ([ADR 0013](0013-explicit-customer-journey-entitlements.md)) binds an Account
Holder to a confirmed Query, and only Sales roles could grant one, to an account that already
existed. Nothing tied an Account Holder to their own Traveller row, so the website could show the
frozen itinerary but not the traveller's group, tour managers, documents or announcements, and a
guardian could not be shown their children ([ADR 0018](0018-link-minors-to-a-guardian-traveller.md)).

The owner decided (7 Nov 2026): Operations invite travellers to the app, also in bulk; sign-in is by
email link or SMS, the traveller's choice; past trips stay visible; minors never get a login and
are seen by up to two guardians; a guardian ticks consent when accepting the invite; the app shows
a trip only once its per-trip pilot is started (`jobCards.appPilot`).

## Decision

**Invites.** Staff with `manage:travellers` who can see the Job Card create one single-use invite per
adult, not cancelled Traveller (`customerTripInvites:createInvites`, up to 50 per call). The staff
browser makes a 32-byte random token and sends only its SHA-256 hash, as the post-tour feedback
links do; the link (`/app/invite#token=…`) is shown to staff once to send. An invite expires after 30
days, and a new one for the same Traveller revokes the old. Only a Traveller recorded as an adult
(`isMinor: false`) can be invited, previewed or claimed: minors are refused, and so is a Traveller
whose age is not recorded, because an unset flag means "not recorded", never "adult"
([ADR 0018](0018-link-minors-to-a-guardian-traveller.md)); the panel says why such a row has no
tick box. A Tour Manager-only grant sees and invites only their own groups. `channel` records how
the link went out.

Operations (`manage:operations`, whole Job Card, app pilot on) can instead have the server email the
link, to one traveller or up to 200 (`customerTripInviteEmails:send`). The server then makes the
token: an HMAC of the invite id under the auth secret, worked out again for each delivery attempt,
so the plain link is never stored and staff never see it. Once an attempt gets no clear answer, staff
read "may have arrived" whatever ends that email later. When staff change or remove a traveller's
email, their unused invite ends, because the link may be in the wrong mailbox. A change of capitals
or spaces only, or a first address, ends nothing. Phone channels are later: WhatsApp in
India and RCS elsewhere (owner, 22 Dec 2026), picked on the server from the number's country code.

**Claiming.** A signed-in Account Holder sends the token (`customerApp:claimInvite`). It creates a
Journey Entitlement with `role: "traveller"`, `source: "trip_invite"`, and the new fields
`jobCardId` and `travellerId` naming the invited Traveller row. The invite is then used; the same
account claiming again gets the same trip, any other account is refused with the same error as a
bad token. One account holds at most one Traveller per trip, and a Traveller is held by at most one
account. An operator grant the account already holds on the same trip gains the Traveller link and
keeps its role. Holding the token is the proof: it went to a contact Operations verified, and the
invite never matches on email or phone ([ADR 0013](0013-explicit-customer-journey-entitlements.md)).

**Guardian consent.** While accepting, the guardian may tick consent for each minor that names their
Traveller row in either guardian slot. Each tick, and each later grant or withdrawal from the trip
page (`customerApp:setParentalConsent`), appends one `customerParentalConsents` row: minor, guardian
Traveller, account, entitlement, consent text version (`2026-11-07`) and server time, with
`source: "guardian_invite"`. It never writes `travellers.parentalConsent`, which is the Operations
mark; neither overwrites the other.

Granting needs a current text version. Withdrawing works with any version, and what the app sent is
kept, cut to 64 characters. The last choice must win although a call can arrive minutes late, twice
or after a newer one from a second phone, and phone clocks cannot be trusted. So each guardian and
child have a `consentTurn` (`customerJourneyEntitlements.consentTurns`) that every counted choice
moves on by one. `getMyTrip` returns it, the app sends it back in `choice` with a random `requestId`
per tap, and a choice counts only while its turn is still the current one: it can override only what
that phone had already shown. An id that replaces an earlier id was rejected because one phone does
not know the other's ids, and an expiry because it needs a clock. The answer (`counted` or
`not_counted`) is final and carries the consent as it stands. After a lost answer
`customerApp:closeParentalConsentChoice` says whether the choice counted and, if not, moves the turn
so that it never can; nothing is stored for an id the server never saw. A choice that changes nothing
is recorded too, because the guardian made it and its retry must find the same answer. A call without
`choice` (older apps) counts when it arrives and returns null; one that changes nothing adds no row
but moves the turn. The invite's tick has no turn, so it never turns consent back on after a
withdrawal on the same trip; the guardian gives it again on the consent screen. A new entitlement
starts with no consent, so the tick counts on a first claim and on a trip taken away and claimed again.

**Reads.** `customerApp:listMyTrips` and `customerApp:getMyTrip` start from the caller's own active
entitlements and return a trip only while its Job Card's app pilot is on. A trip is addressed by its
entitlement id, never a Job Card id. A traveller sees their own Traveller row and the minors who name
it as a guardian: their own name and group code, the minors' names, status words for passport, visa
and ticket for themselves and each of those minors (never files, numbers or dates; passport status is
reduced to "Received" or "Pending"), the tour managers assigned to the whole trip or to their own group (name, phone, reporting
note), the trip contacts marked for travellers, the published day plan (their own Travel Batch's when
it has one, otherwise the trip's), the hotels of the trip and their own Travel Batch, the flights the
records say are theirs (their bookings' before a guess, below), and the announcements sent to them or their minors by a tour manager or the
office. Hotel instructions, PNRs, ticket numbers and fares are never sent. No prices
are returned. Nobody sees another traveller's documents or messages: an entitlement without a
Traveller row sees the trip, itinerary and trip-wide tour managers; an organizer also sees the
announcements the tour manager sent to the whole trip, and nothing sent to a group or a few people.
"Whole trip" is the sender's explicit choice (`fieldSync:recordAnnouncement` with
`audience: "trip"`), kept only when it went to every travelling traveller from a whole-Job-Card
grant, never inferred from the recipient list: a message to the only traveller on a trip is still
personal when others are added later. Until Citius Connect sends that choice, organizers see no
announcements.
A Traveller later marked a minor, or whose age record is cleared, loses the app view. A claimed
invite is shown only in the app, behind the pilot; it does not add a packet to the website
`/account` page. On that page a traveller-role packet carries no CRM facts (query code, lead
source, preparation status, ticketing scope, group size). Past trips stay listed for as long as
the entitlement and the pilot do.

**Whose flight it is.** The owner decided in December 2026 that a booking decides. One rule
(`convex/lib/travellerFlights.ts`) serves the app, the Traveller app tab and the PNR form:

1. A flight is known to be theirs when a seat of theirs names it, or a booking they are on does: a
   seat Assigned or Held on the PNR, or a ticket Pending Issue, Issued, Name Change Required or
   Reissue Required.
2. Two known flights with a leg on the same day are both shown when, on every such day, their legs
   form one chain: each lands where the next leaves, and not after it leaves when both times are
   known. "Mumbai (BOM)" and "BOM" are one place; an unknown place ("TBA", "N / A", "Later")
   connects to nothing, and a time that can be read in two ways is unknown. If they do not connect,
   none of them is shown, whole flights, and staff see that the bookings clash.
3. Otherwise it is a guess, as before: the Travel Batch's flight, else the trip's, unless two leave
   that day or it seats others and not them. A guess with a leg on any day of a known flight is
   dropped whole. A flight they were taken off (their own ticket on its PNR is Cancelled, Refund
   Pending or Refunded, or their seat is released, which is the status Available) is not
   guessed for them either, and no other flight takes its place.

A PNR without a flight, or whose flight is gone or on another Job Card, changes nothing. A leg whose
date cannot be read clashes with nothing and keeps its place in the itinerary. Every list is read one
row past its limit: a full one is never guessed from, booked flights are fetched by id, and staff get
no number instead of a wrong one. The answer's shape did not change, and no PNR code or ticket number
is in it.

**Feedback.** `getMyTrip` returns `feedback: { state, closesAt }`: `closed`, `open` from the trip's last
day in India, or `sent`. `closesAt` is null until something closes it by itself. `customerTripFeedback:send`
takes the public form's six comments and limits, once per Traveller, and answers a repeat with the
same client id and comments as it answered the first. Only a caller with their own Traveller row can
send; the name and email are that row's, never the app's. Photos go to `POST /customer-app/feedback-photo`
on the Convex site with the caller's token, through the same size, type, count, location-data and
thumbnail rules as a link's photos, and only onto feedback the same account sent. Responses need a request, so a Job
Card gets one with `source: "app"` whose `tokenHash` is not a hash and which is already expired: no
link can open it. The response names its Traveller, its source and the account that sent it, the last
only so that deleting the account can find it. Feedback writes nothing on the Traveller row, so it
never records marketing permission.

**Minors' document status.** The owner decided on 22 Dec 2026 that a parent sees their child's
passport, visa and ticket status. So `documents` and `checklist` carry a minor's rows after the
caller's own. They hold what the app shows travellers about themselves: status words, never files,
numbers or dates. It reaches only a guardian named on the minor's row, on the same trip.

**Checklist.** `getMyTrip` returns the Job Card's published checklist (`checklist`, absent without
one) as one row per item for the caller and each minor in their care: `todo`, `done` or `not_needed`.
Passport, visa and ticket items are read from the Traveller row, so they are confirmed by Citius and
never self-certified; other Citius items are set by staff. `customerApp:setMyChecklistItem` lets the
caller tick only the published items meant for travellers, only for themselves or those minors, and
sending the same tick twice changes nothing. One `travellerChecklistStates` row is stored per
Traveller and item, only while it is not `todo`, and it names no account.

**Destination photos.** Each trip summary carries `cover`: a website path to a photo of its
destination and the photo's BlurHash, matched by a whole word in the destination
(`convex/lib/customerAppCovers.ts`), or null. The photos are Citius's own website images; ten
existing place photos are also published under `public/images/destinations/` so they have stable
URLs. Only photos about 1,000 px tall or more are listed, because the app crops them to portrait
on 3x screens; Goa, Vietnam and Mussoorie need larger photos first. The app shows the BlurHash at
once, then a 96 px preview, then the photo at the screen's pixel width through the website's image
optimizer at the site's own quality.

**Trip photo.** Staff can put their own photo on a Job Card, one Travel Batch or a destination page
(`convex/crm/tripPhotos.ts`). It comes before the website's photos in `cover`, in this order: Travel
Batch, Job Card, published destination page. `cover` also carries `width`, `height` and `focus`,
the point (0 to 1 from the top left) to keep in view when cropping; an app that does not know them
crops from the centre. The website's own photos carry them too. Installed apps load `cover.path` through the website's image optimizer, which
sends no session, so the photo is served from a public website path, `/trip-photo/<32 random hex
characters>.webp`, and never from a storage URL. That is acceptable only because it shows a place:
staff are told so, and camera data and location are removed on upload. A replaced photo gets a new
address and its file is deleted; caches may hold a copy for up to a day.

**Trip map.** The app keeps the map of a trip on the phone, for use without a signal. It names the
squares the trip's places need (`customerTripMap:ask`), and the server cuts them once from
OpenFreeMap's weekly world file into one file in Convex storage (`convex/lib/tripMaps.ts`,
`convex/lib/tripMapCut.ts`). Everyone on the trip who needs the same squares shares the piece. The
limits are named at the top of `tripMaps.ts`; cuts of all trips wait in one queue and run one at a
time. OpenFreeMap sees the app's name in the User-Agent and nothing of a traveller or a trip.
The app can also name the heights that make the hills. They come from the open Terrain Tiles on
Amazon S3 under the same rules (`convex/lib/tripMapHeights.ts`) and lie in the same file. The map
never fails for them: a height that is slow, missing, broken or too much is left out, the highest
zoom first, and after a failed cut the next is made without any. Such a piece stays without them until
it is cut again.

- *Who.* `ask`, `get` and `GET /customer/trip-map` each check that the trip is open to the caller, as
  every read of the trip does. The route sends the file itself: a storage address works for anyone
  who has it, so it never leaves the server.
- *How long.* A deleted Job Card takes its pieces along (`crm/jobCardDeletion`). A Traveller taken off
  the trip and a deleted account lose access at once; the piece stays for the others. A piece nobody
  on the trip has asked for in 30 days is deleted, which also covers a trip with nobody left on it
  and squares from before the places changed. The file always goes in the same transaction as its row.
- *How much.* One person can have two new pieces cut a day for a trip, and a trip twenty; a trip keeps
  twenty. Asking for a piece that is there is free. A person counts for the last two pieces they
  asked for on a trip, for a week; asking for a newer one lets go of the oldest. When a trip has
  no place left, the first to go is what nobody wants, then what people wanted before their newest.
  What someone else wants now is never removed, and with every place taken that way a new list is
  refused. A person can start twenty downloads a day over all their trips; after that the route
  answers 429 before it touches the file. A download our storage failed answers 503 and is not
  counted.
- *What it holds about people.* `customerTripMapWants` has the account id, the piece and the time, at
  most two rows for a person on a trip. A row is deleted a week after they asked, and earlier with
  their access to the trip, their account, the piece or the Job Card. `customerTripMapUses` has one
  row for each new piece and each download, with the account id and the time, deleted after a day or
  earlier with the Job Card or the account.
- *When a cut fails* it is tried again after 1 minute, 10 minutes, 1 hour and 6 hours, then given up for
  a day. A cut with its upload gets two minutes. Five minutes after it began, `clearAfterCut` ends it if
  it was stopped and deletes a file it stored without anyone being told; an hour later that is
  looked for once more.

**Destination information.** `getMyTrip` returns `destinationInfo` when the Job Card names a page of
the library and that page is published: the title, the introduction, the sections, the page's own
`photo` when it has one (the shape of `cover`) and the note written for this trip. The field is absent otherwise, so the app shows no section. All of it is written by
Operations; nothing is generated or guessed from the destination, and a draft is never sent. It is
the same for everyone on the trip and names no traveller.

**Sign-in.** Better Auth's email-link plugin (`magicLink`), links that open one
session, are valid for 10 minutes and are stored hashed. The email points to the website's `/app/sign-in` page, which passes the token in the
URL fragment to `citius://sign-in?token=…`; the app calls `/magic-link/verify` itself, so the session
lands in the app's SecureStore and no session cookie travels in a URL. Staff emails, including the
bootstrap Admin mailboxes, get no link (the response is the same, so the form does not reveal
them). Each link is bound to the phone that asked for it: the app keeps a random secret, sends its
SHA-256 digest with the request (`metadata.deviceDigest`) and the secret itself in the
`x-citius-sign-in-device` header when it verifies; a link forwarded to another phone signs nobody
in, so nobody can be signed in to someone else's account and then claim their own invite into it.
Before accepting, the app shows which account the trip will be added to. When the answer to a first
open is lost, the same phone may open the same link again for 5 minutes after that first open
(`SIGN_IN_LINK_REOPEN_MS`) and gets the session it already made, never a second one: the link's row
keeps the session's id until the daily purge. A session that ended in between (sign-out, password
reset, account deletion), an address that became staff's or left the account, another phone or a
later try is refused as an invalid link. A Convex HTTP action
sees no client IP it can trust, so links are limited on rows of digests
(`customerAppSignInLinks`), bounding what an inbox can receive rather than who asks:
five an hour per inbox, after folding aliases that reach one inbox (case, `+tags`, Gmail dots and
googlemail.com, Yahoo `-` disposable addresses). An address that already has a login, or a request
carrying the SHA-256 of a pending trip invite (the app sends the hash of the invite it opened; the
server matches `customerTripInvites.tokenHash`), is "trusted". An invite vouches only for the
invited traveller's email on file or for at most two other addresses a day, and only three times
an hour, so a leaked invite link cannot waive the limits for anyone else. No domain or volume
limit applies to a trusted request, so a corporate group can all sign in at once after a bulk
invite and junk requests cannot lock them out. Other addresses also meet a limit of thirty an hour per domain (any domain that is
not a large shared provider), which bounds catch-all domains and subdomain addressing that no
folding can see, and logs `customer_app.sign_in_domain_limit`. Both answer like a sent link. The
ten-an-hour phone limit counts a digest the caller chooses, so it only slows a looping app; it is
not a security control. Past 300 links an hour across the app, trusted
requests are still served, others are refused silently and an alarm is logged
(`customer_app.sign_in_overall_ceiling`): a flood can delay a stranger's first sign-in, never lock
out a customer or an invited traveller. `sendMagicLink` answers at once and the same way
for every request: it seals the request (address, link token and digests, AES-GCM under a key
derived from the auth secret, so the scheduler's records never hold them readable) and schedules
`customerAppSignInDelivery:processSignInLink`, which does every check and sends the email. Nothing
is held open while it works, and neither the answer nor its timing shows whether an email went out
or whether the address has a login. Every
refused request also deletes the link Better Auth stored before the limit was checked, which
holds the address. The daily job `jobs.purge_customer_app_sign_in_links`
deletes requests older than a day with each link's Better Auth verification row, which holds the
address; account deletion deletes the account's requests and those rows at once, expired or not. The `/app/invite` and `/app/sign-in` pages run no page
analytics. Delivery shares the verification email's
ledger purpose and Live Feature Control. SMS sign-in is a seam in the app until sent.dm and DLT
registration exist; it will use Better Auth's `phoneNumber` plugin.

## Consequences

- Schema changes are additive: two optional entitlement fields, one index, a new `source` literal,
  and three tables. No backfill.
- Better Auth's own per-IP rate limit is off for `/sign-in/magic-link` and `/magic-link/verify`
  (`rateLimit.customRules`). With no client IP it can trust, it put every caller in one in-memory
  bucket per path, which could refuse a whole corporate group signing in after a bulk invite and
  stopped no attacker; the per-address limit above and the device-bound, one-session link do the
  work. Email+password sign-in and the auth emails are limited per address in the database
  (`convex/lib/authAttemptLimits.ts`); Better Auth's limiter is off for those paths too.
- Revoking a traveller's app access (`customerTripInvites:revokeTravellerAccess`) ends the
  entitlement, not the account. An operator grant that a claim only linked to the Traveller keeps
  its access and loses the Traveller link. The owner's rule that access is never fully removed is kept by
  Operations practice: the control exists for wrong-person claims.
- On a phone with the app, the sign-in and invite links open the app directly (Universal Links on
  iOS, App Links on Android): the website serves `/.well-known/apple-app-site-association` and
  `/.well-known/assetlinks.json` for `/app/sign-in` and `/app/invite`, built from
  `CUSTOMER_APP_APPLE_TEAM_ID` and `CUSTOMER_APP_ANDROID_CERT_SHA256`. Until those are configured
  the files are not served and the links open the page, whose `citius://` hand-off can be claimed by
  another app that registers the same scheme. The token is single-use and short-lived, and the
  website page never holds a session, which bounds that exposure; the verified links remove it.
- Consent records are kept exactly as long as the trip records they cover (owner decision, 7 Nov
  2026). Deleting a Traveller deletes their app invites and the consents recorded for them as a minor;
  deleting a Job Card deletes all of its invites and consents. Deleting only the guardian keeps the
  consent until the minor goes. The traveller anonymisation job (`jobs.anonymise_past_travellers`, three years after the
  trip) deletes the consents recorded for a minor, the app invites issued to a traveller and the
  traveller's checklist ticks when it anonymises that Traveller. Account deletion
  ([ADR 0019](0019-self-service-customer-account-deletion.md)) deletes the consents the account
  recorded, revokes its trip entitlements and writes the deletion tombstone into the invite it
  claimed (`claimedByAuthUserId`), which stays as Operations' record until the anonymisation job.
- Feedback sent from the app is deleted with its photos when staff delete the Traveller or the Job Card,
  and three years after it was sent (`jobs.purge_old_feedback`). Deleting the account that sent it
  deletes the photos and keeps the comments without the person (owner answer, 22 Dec 2026,
  [ADR 0019](0019-self-service-customer-account-deletion.md)). Anonymising the Traveller removes the
  name, email and Traveller link in the same way and keeps the photos.
