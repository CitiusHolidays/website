# Customer Travel Account context

The Customer Travel Account is the authenticated, customer-facing projection of journeys and
account facts. It is not the Staff Workspace, a Client database view, or a Traveller document
portal.

## Language

**Customer Account Holder**:
The authenticated person represented by the server's canonical issuer-qualified identity. An
Account Holder can have one or more explicit Journey Entitlements. A matching contact email is
reconciliation evidence only and never grants access.
_Avoid_: Client contact, Traveller, staff user, browser-supplied user ID, email as ownership

**Client**:
The person or organization purchasing or receiving Citius service in the CRM. A Client may have
several contacts and Travellers, but a Client record alone grants no Account access.
_Avoid_: Account Holder, authenticated principal, automatic organizer entitlement

**Traveller**:
One person travelling under a journey or Job Card. Being a Traveller does not automatically expose
the organizer's commercial facts, sibling Travellers, or Sensitive Travel Documents.
_Avoid_: Client contact, Account Holder, all passengers sharing one authority

**Booking**:
The payment and reservation record created by the public booking flow. Its authenticated purchaser
receives a purchaser Journey Entitlement; payment identifiers and internal notes are not Account
journey fields.
_Avoid_: Confirmed Offer, Query, email-owned reservation

**Booking Tax Invoice**:
The immutable GST tax invoice issued for a confirmed Booking's payment, numbered in its own
website-booking series. Only the Booking's purchaser may download it from the Account; it is not a
CRM Job Card invoice and grants no other access.
_Avoid_: Job Card invoice, receipt-only email, invoice regenerated from live trip or company data

**Customer Journey**:
A read-only Account projection backed by either a public Booking or an immutable CRM Confirmed
Offer. It exposes only the facts allowed by its Journey Entitlement.
_Avoid_: editable Proposal, Staff Workspace record, Sensitive Travel Document collection

**Journey Entitlement**:
An explicit server-owned relationship between one canonical Account Holder identity and one
Booking or confirmed CRM journey. It records the holder's role (`purchaser`, `organizer`, or
`traveller`), narrow read capabilities, source, grant provenance, and revocation state.
_Avoid_: normalized-email match, Client-wide access, Job Card membership, browser ID

**Account Deletion**:
The Account Holder's own, immediate removal of their login and account-owned data (ADR 0019).
Bookings, payment records and Job Card Travellers are kept, detached from the login; a
content-free receipt records that it happened.
_Avoid_: deactivation, closing a Client, deleting Travellers, staff offboarding

## Allow and deny outcomes

| Scenario | Outcome |
| --- | --- |
| Public purchaser completes a Booking | Allow that Booking through a purchaser entitlement created in the same mutation. |
| CRM operator grants an organizer or Traveller a confirmed journey | Allow only that immutable confirmed-journey packet through the explicit grant. |
| The organizer of a confirmed journey asks for its invoices, while customer payments are switched on | Allow the number, amounts and due date of each issued invoice, and paying what is due. Drafts are not shown. |
| A Traveller on the same trip asks for them | Deny, with the answer that an invoice which does not exist gets. |
| Shared corporate or family email matches a Client | Deny; contact equality is not an entitlement. |
| Account Holder changes email | Preserve access because the canonical identity and entitlement, not email, own it. |
| Duplicate Client rows share contact details | Do not merge authority or fan out journeys. |
| One sibling Traveller has an entitlement | Do not expose sibling Traveller journeys or documents. |
| Same subject appears under a different issuer | Deny legacy ownership unless one authoritative identity link maps that exact issuer-qualified identity. |
| Canonical and legacy ownership conflict | Deny and create a privacy-safe quarantine item for operator resolution. |
| Account Holder deletes their account after a fresh sign-in and typing DELETE | Allow; delete the login and account-owned data, detach and keep bookings, and record a content-free receipt. |
| A staff login asks to delete itself through Account settings | Deny; staff records belong to HR. |

## Invariants

- The server derives Account Holder identity from the authenticated token. Browser IDs, route IDs,
  emails, phone numbers, Client IDs, and Traveller names are never authority.
- The name an Account Holder types in their Account stays: page loads, sign-ins and merged duplicate
  profiles never put the login's name back, and booking emails and Booking Tax Invoices use it.
  `userProfiles.nameTypedAt` records it. Without it the login's name counts and keeps coming in.
  Staff logins keep the login's name. A name is never authority.
- The Account form sends only the details changed in it, and a detail that is not sent stays as saved,
  so a tab opened earlier cannot undo a newer name or phone number.
- Account journey packets explain their entitlement role and source.
- CRM Confirmed Offer facts remain immutable and read-only in Account.
- A confirmed trip also shows the published Visa part of the destination page staff chose on its Job
  Card, with the day it was last checked. It is the same for everybody on the trip, opens no trip,
  and is unrelated to anyone's own visa record
  ([the Visa part](../PORTAL_CRM_WORKFLOWS.md#the-visa-part)).
- Account access grants no Staff Workspace permission and no Sacred Bharat group/progress authority.
- Customer Document Intake remains a separate one-Traveller capability governed by
  [ADR 0012](../adr/0012-customer-document-intake-security-contract.md); a Journey Entitlement does
  not grant document upload or download.
