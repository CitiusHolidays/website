# Citius CRM Context

This glossary names business concepts in the Citius CRM portal so implementation tickets use the same language as the operation.

## Language

**Staff Workspace**:
The internal Citius application experience used by staff to carry out CRM and travel-operations work. Its current layout and presentation are the canonical baseline and it is never exposed to customers. Shared-component adoption may standardize implementation internals but must preserve its visible composition and workflow behavior.
_Avoid_: Customer-facing account, marketing site, forcing customer presentation patterns onto staff workflows, treating foundation adoption as permission to redesign the workspace

**Due soon**:
The few departures, open queries and unpaid invoices a staff member may see whose date comes next, listed in the Staff Workspace navigation. Only an invoice can be overdue.
_Avoid_: A task list, a reminder, notifications, the full list of departures or invoices

**Customer Travel Account**:
The authenticated customer-facing experience for viewing journeys and managing personal or account information. Its current layout and presentation are the canonical baseline. It may share implementation foundations with the Staff Workspace, but it remains visually distinct and grants no staff CRM access.
_Avoid_: Staff Workspace, public marketing site, treating shared interface foundations as shared permissions or identical presentation, redesigning the account merely to adopt shared primitives

**Travel Series / Travel Batch**:
A full trip instance under one Job Card for group travel where different passenger groups go to the same place on different dates or schedules. The portal UI calls this "Travel in Series"; backend fields and import/export columns still use travel batch terminology (`travelBatchId`, Travel Batch). A Travel Batch has the same operational fields the trip would have if it were not split into series; the batch only separates people by time and day while preserving one Job Card.
_Avoid_: Batch identity as loose document fields, reduced batch metadata, separate Job Card per batch, changing storage fields only to match the UI label

**Ticketing Scope**:
The sales-level indication of whether a Query needs domestic ticketing, international ticketing, both, or no ticketing work. A Ticketing assignment is required only when the scope is Domestic, International, or Both; `Not required` creates no Ticketing Head alert or assignment task.
_Avoid_: Ticketing person dropdown at sales query creation

**Assigned Sales Rep**:
The Sales person selected on a Query as its commercial owner. The selection defaults to the Query creator but may differ when a Director or another authorized person raises the Query; Job Card initials come from the Assigned Sales Rep.
_Avoid_: Assuming the Query creator is always the Sales Rep, using the Job Card creator's initials

**Finance Head**:
The staff member whose job role is Finance Head and who receives finance-head notifications for confirmed orders and Job Card handoff.
_Avoid_: All Accounts staff, configurable HOD Finance without role match

**Query**:
The Sales-owned record for a client enquiry, including travel intent, ownership, and the commercial workflow that follows it.
_Avoid_: Proposal, Job Card, treating a Contracting progress update as a Sales outcome

**Proposal**:
The itinerary and per-person commercial offer prepared by Contracting and Ticketing for Sales review. A Proposal can remain a Draft while its itinerary or pricing is incomplete.
_Avoid_: Confirmed Offer, client-delivery state, Job Card authorization

**Sales Decision**:
The Sales-owned decision on a Query: Under Discussion, Date/Destination Change Required, Order Confirmed, or Order Lost. The legacy stored literal `Proposal in discussion` is presented as Under Discussion in the UI.
_Avoid_: Contracting Progress, contracting-owned confirmation or loss, Closed

**Contracting Progress**:
The operational state of Contracting work on a Query, from receipt through proposal preparation and handoff to Sales. It does not decide whether the order is confirmed or lost.
_Avoid_: Sales Decision, Order Lost as a Contracting action, client-delivery state

**Lead Stage**:
The Sales pipeline classification for a Query: Inquiry, Proposal, Negotiation, Confirmation, or Lost. It supports pipeline reporting and is not the command that confirms or loses an order.
_Avoid_: Closed, Sales Decision, Contracting Progress

**Proposal Doc**:
The current downloadable Proposal document attached to a Proposal. Compatibility fields and APIs may call it `finalizedPdf`, but that internal name is never user-facing and does not create a client-sent state.
_Avoid_: Finalized PDF, client-ready state, Proposal Handoff

**Proposal Pricing Complete**:
Proposal Pricing Complete means the Proposal is ready for Proposal Handoff to Sales when both selling price and cost price per person are entered. It does not authorize client delivery or Job Card creation; Sales must first confirm the order.
_Avoid_: Client-ready, Job Card-ready, treating Draft pricing gaps as workflow-ready

**Proposal Handoff**:
The workflow transition where a Proposal leaves Draft preparation and is sent to Sales. Proposal Handoff requires Proposal Pricing Complete; client delivery is not a separate Proposal state.
_Avoid_: Mark client sent, allowing Sales review or downstream Job Card opening from a pricing-incomplete Proposal

**Commercial Record Chain**:
The linked Query, Proposal, and Job Card that carry a travel opportunity from enquiry through confirmed operational work. Commercial files are visible throughout this chain without being copied, while passport, visa, expense, finance, and HR files retain their separate sensitive-access boundaries.
_Avoid_: Duplicating files between linked records, inheriting sensitive-document access through a commercial link

**Commercial Files**:
The non-sensitive files attached to a Query, Proposal, or Job Card and shared through the linked Commercial Record Chain, including proposal working files and the Proposal Doc. They are visible read-only outside the owning team while remaining managed at their source.
_Avoid_: Working files as a separate record, copying files between linked records, sharing passport, visa, expense, finance, or HR files through the commercial chain

**Document Preview**:
The read-only Staff Workspace experience for viewing an authorized file without downloading it first. It preserves the file's existing access boundary, keeps Download available as a separate action, and does not extend into the Customer Travel Account merely because the underlying viewer is reusable.
_Avoid_: Treating View as Download, granting broader file access, editing or collaboration tools, merging Staff Workspace and Customer Travel Account presentation

**Production Test Recipe**:
An Admin-only, side-effect-free procedure that exercises one named major Production capability or external-effect seam through controlled substitutes and records only test evidence. It does not create CRM or other business records, send communications, charge payments, or affect ordinary traffic; ordinary CRM behavior remains owned by the automated test suite.
_Avoid_: Isolated override, synthetic production record, test surface, using live customer or staff effects as test evidence

**Major Production Capability**:
A Production behavior whose failure can affect public submissions, communications, an external provider, money movement, public availability, or critical unattended processing, or whose real boundary is not fully characterized by the automated test suite.
_Avoid_: Treating every CRM action or ordinary record operation as a major capability

**Live Feature Control**:
An Admin-only setting that changes normal traffic or effects for one independently recoverable Production capability. Capabilities share a control only when their failure and restoration boundaries are inseparable.
_Avoid_: Test override, control plane toggle, combining unrelated scheduled jobs behind one switch

**Production Change Set**:
A reviewed, atomic collection of Live Feature Control changes applied to one explicitly identified target with one reason and one restoration policy. Every change succeeds together or none takes effect.
_Avoid_: Immediate per-row mutation, partially applied controls, carrying a reason silently into later changes

**Automatic Restoration**:
The audited, atomic return to the complete state that immediately preceded a Production Change Set when its restoration time arrives.
_Avoid_: Expiry to a fail-closed state, reset to catalog defaults, silent restoration without evidence

**Configured State**:
The Admin-selected state of a Live Feature Control, presented as Available or Paused independently of whether another control currently blocks the capability.
_Avoid_: On, Off, deriving the switch position from dependency resolution, presenting a blocked capability as an unconfigured control

**Normal Behavior**:
The catalog-owned behavior of a Production capability when no Admin override is present. Returning to Normal Behavior is an explicit action and is distinct from choosing Available or Paused. Screens call it the default setting and name whether that is on or off.
_Avoid_: "Default" without naming the result, reset without naming the resulting behavior, assuming Normal Behavior means fail-closed

**Blocked Capability**:
A capability whose Configured State is Available but whose required Live Feature Control is Paused. Removing the block resumes the capability without rewriting its Configured State.
_Avoid_: Displaying the capability as Paused, repeatedly enabling an already-available control, exposing raw dependency keys to explain the block

**Operational Safety Kernel**:
The non-disableable mechanisms required to authorize, apply, audit, test, and automatically restore Live Feature Controls, together with completion paths for already-started payments.
_Avoid_: Exposing recovery mechanisms as ordinary controls, allowing a paused scheduled-job group to prevent Automatic Restoration

**External Tour Manager Login**:
A narrowed Tour Manager sign-in that the Operations Head or a director/admin grants from an external tour manager's profile. It reaches only the trips the person is assigned to (those Job Cards, their group's travellers, visa and ticket rows, field features, post-tour feedback and report, and their own trip expenses), never sees passport data in the CRM, takes no part in HR flows, and ends only when someone switches it off.
_Avoid_: Staff record, employee, creating a full staff record for a contractor, automatic expiry

**Client**:
The person or organization record that receives Citius travel service and carries primary contact details; a Client may be associated with one or more Travellers.
_Avoid_: Treating the Client record as the Traveller, using a Job Card as an identity factor, sharing every Traveller's documents with every Client contact

**Traveller**:
An individual person travelling under a Job Card. Traveller is the canonical unit for operational records and for customer document intake, even when several Travellers share one Client or booking.
_Avoid_: Passenger as a separate domain entity, one document scope for an entire Job Card, assuming the Query creator is the Traveller

**Minor**:
A Traveller under 18 on the trip's start date (the Travel in Series start, else the Job Card start). A minor has no login of their own and is linked to a Guardian; an unrecorded age is unknown, not adult.
_Avoid_: Child room type, infant fare type, treating an unrecorded age as adult

**Guardian**:
An adult Traveller on the same Job Card responsible for a Minor; a Minor has up to two Guardians (for example both parents). The link is recorded on the Minor; it is not parental consent and grants no Customer Travel Account access by itself.
_Avoid_: Guests travelling with, Client contact, a minor or a traveller on another Job Card as guardian

**Parental Consent**:
A separate, auditable fact that a parent or guardian consented for a Minor. Today Operations record it as the "Parental consent received" mark on the Minor's Traveller row; a future guardian tick at trip-invite acceptance will be a distinct source. It exists only while the Traveller is a Minor.
_Avoid_: Inferring consent from a Guardian link, a matching email or Promotional email permission

**Passport Name Scan**:
A staff-started read of one Job Card's Google Drive folder of passport scans that extracts each Traveller's surname, given names and other passport fields, through the CRM's own connected Google account and Drive's built-in OCR. It suggests a matching Traveller but never changes one: a person confirms each name before it is applied, and the other fields are then saved unchecked where the Traveller has none. It stores the names, and the other fields only encrypted, never OCR text, and is deleted 90 days after the trip ends (ADR 0021, ADR 0022).
_Avoid_: Passport upload, passport scan storage, auto-applying names, calling a scanned field verified, creating Travellers from a scan (a **Trip passport** does both, a Passport Name Scan never does)

**Trip passport**:
A passport file dropped on a Job Card or put into that Job Card's own Google Drive folder, which the CRM reads by itself. A clear one completes the Traveller it belongs to or creates one, and is Not checked until a person compares it with its picture. Anything doubtful waits for a person with a reason. It is deleted with its folder 90 days after the trip ends (ADR 0023).
_Avoid_: Passport Name Scan (the scan a person starts), verified passport, passport import

**Passport check**:
A staff member's decision, after comparing a Traveller's name and passport fields with the document, that they match (verified) or need a correction. Without a decision it is pending. It goes back to pending whenever the scan, the fields or the Traveller's name change (ADR 0022).
_Avoid_: Passport status (`Received` means only that the passport was collected), passport validity, visa approval

**Customer Document Intake**:
The time-limited, customer-facing workflow through which one Traveller submits requested sensitive travel documents to the Citius CRM without receiving staff portal access.
_Avoid_: Commercial Files upload, open public upload, granting a customer CRM credentials

**Intake Link**:
A short-lived, single-use capability that identifies one Traveller's requested Customer Document Intake and expires after completion or its security window.
_Avoid_: Reusable customer login, a bearer URL that authorizes a whole Job Card, treating the link alone as proof of identity

**Sensitive Travel Document**:
A passport, visa, identity, or travel document submitted through Customer Document Intake and governed by its own encryption, access, retention, and audit boundaries rather than the Commercial Record Chain.
_Avoid_: Commercial File, unencrypted attachment, inheriting access from a linked Query or Proposal

**Source-owning team**:
The team authorized to upload and delete Commercial Files on their source record; all other teams with chain access can read and download those files but cannot change them.
_Avoid_: Uploader-only ownership, per-file ad hoc sharing, granting write access to every team that can view the chain

**Team File Area**:
The team-owned portion of a Commercial Files source, allowing multiple participating teams to manage their own non-sensitive files on the same Job Card while everyone with chain access can read them together.
_Avoid_: One shared write bucket, assigning Job Card files only to the last uploader, exposing sensitive team documents through the commercial chain

**Recoverable Deletion**:
The state entered when a user explicitly deletes a Commercial File: it leaves normal views, remains restorable for 14 days, and is then permanently purged by the system.
_Avoid_: Immediate hard delete, administrator-driven purge, treating replaced Proposal Docs as deleted files

**Proposal Doc History**:
The retained, private collection of previously active Proposal Docs that can be restored as the current document; a replacement creates history and is not itself a deletion.
_Avoid_: Overwriting the only Proposal Doc, exposing every historical version to read-only teams, moving replacements directly to Recoverable Deletion

**Budget per Person**:
The traveller's pre-tax target price per person recorded on a Query. Opportunity value is the Budget per Person multiplied by the number of passengers.
_Avoid_: Total trip budget in the per-person field, tax-inclusive budget

**Selling Price per Person**:
The pre-tax selling price for one passenger on a Proposal or Confirmed Offer.
_Avoid_: Total trip selling price, tax-inclusive selling price

**Confirmed Offer**:
The immutable commercial snapshot selected and finalized by Sales when an order is confirmed, containing passenger count, per-person land, airfare, visa, selling price, and travel dates. A Job Card receives its commercial values from this snapshot rather than from a later-edited Proposal.
_Avoid_: Live Proposal values as the confirmed commercial record, Accounts changing confirmed commercial amounts

**Profit per Person**:
The Selling Price per Person minus land, airfare, and visa cost per person, excluding tax. It is calculated from the Confirmed Offer and is distinct from the manually entered Approx. Margin.
_Avoid_: Tax-inclusive profit, using Profit per Person as Approx. Margin

**Job Card**:
The operational record opened by Accounts after Sales confirms an order. Its number identifies the Sales-owned booking across Sales, Contracting, Ticketing, and Operations dashboards.
_Avoid_: Creating a Job Card before order confirmation, using the Accounts creator as the commercial owner

**Traveller app**:
The tab of a Job Card with everything its travellers see of the trip in the Citius customer app. **Travellers see this trip** is its switch: off, the trip shows in nobody's app, the tour managers' included.
_Avoid_: Customer Travel Account, tour manager app, a separate application for staff

**Day Plan**:
The trip's days and stops as Operations write them for travellers and tour managers, for the whole trip or one Travel Batch. Only a published version is read outside the office, and it never changes.
_Avoid_: Proposal itinerary, Reference Itinerary, editing a published version

**Destination Page**:
What travellers read about a place, written once by Operations and reused by every trip there. A Job Card shows one only when Operations choose it, with a note for that trip alone if they want.
_Avoid_: Public website page, a page per Job Card, picking one automatically

**Office Check-in**:
A staff member's clock-in and clock-out for one work date at their assigned office, with the verification evidence recorded at each step. It shows who is in the office and whether the Branch Verification Rule was met; it is not payroll, timesheets, or continuous location tracking.
_Avoid_: Attendance system, proof of presence, tracking, treating a failed or uncertain signal as proof of absence

**Away Reason**:
What a staff member says they are doing when their own clock-in check did not pass: On tour, Sales call, or Work from home. It is their statement, shown to their overseers beside the evidence; it never admits a held check-in. On tour and Sales call carry an Away Location: the exact point read from their device when they answered, which overseers can open in Google Maps to check.
_Avoid_: Treating the answer or its location as proof, saving On tour or Sales call without a fresh location, writing the point into the audit trail, asking when the office has no rule, answering for someone else

**Branch Verification Rule**:
The Admin-configured rule for one office naming which signals a check-in must satisfy (office network, location, both, or either) and whether the office is in Report only or Enforce mode. The server evaluates every named signal; the staff member does not choose a method.
_Avoid_: Employee-selected verification method, enabling Enforce without a completed pilot, invented office IPs or coordinates

**Check-in Review**:
The audited manager action that accepts or rejects a check-in, corrects its times, or records a manual entry, always with a reason. Reviewers oversee their office or direct reports and never review their own record.
_Avoid_: Silent override, editing evidence, self-approval
