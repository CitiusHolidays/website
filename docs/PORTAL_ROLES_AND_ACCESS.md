# Portal roles and access

Executable source of truth: `convex/crm/lib/rolePolicy.ts`. `convex/crm/lib.ts`
re-exports that policy for backend consumers. The matching client constants
live in `src/lib/portal/constants.js`, and client-only affordance checks live in
`src/lib/portal/permissions.js`.

Every provisioned staff user with at least one role also gets baseline access to request leave, view expenses, and create expenses. Users with multiple roles receive the union of all permissions.

Directors receive every portal permission, including staff administration,
dropdown/settings administration, and activity-log access. Director Cement uses the restricted director permission set: every permission except
`manage:staff`, `manage:dropdowns`, and `view:activity`. Both retain the
explicit director override actions described below.

## Roles

| Role | Stable responsibility | Notes |
| --- | --- | --- |
| Admin | Full system administration. | Receives every permission. |
| Directors | Executive and system-wide operational oversight. | Receives every permission, separately from `DIRECTOR_PERMISSIONS`. |
| Sales Head / Sales | Query ownership, pipeline, and Sales Decision. | Head adds team and approval oversight. |
| Contracting Head / Contracting | Proposal costing and Contracting SPOC work. | Head adds assignment, team, and approval oversight. |
| Accounts Head / Accounts | Confirmed-order Job Cards and finance workflow. | Head adds query and team oversight. |
| Operations Head / Operations | Traveller, visa, hotel/rooming, and delivery operations. | Head adds assignment and sensitive-data oversight. |
| Head of Ticketing / Ticketing | Ticketing execution and assigned proposal inputs. | Head has team oversight; assigned Ticketing can manage proposal costing. |
| Tour Manager | Assigned trip context and own expenses. | Record assignment still limits visible work; travellers narrow to the assigned batches, and passports open only in the field. |
| External tour manager login | Not a role: a Tour Manager login granted from an external profile. | Fixed permissions `view:jobCards`, `view:travellers`, `view:visa`, `view:ticketing`, `view:expenses`, `create:expenses`; own assignments and own group only; no passport data in the CRM; post-tour feedback and report for own trips; no other staff-wide pages or HR flows (see below). |
| Finance | Finance, expense approval, and reports. | Does not inherit Accounts Job Card creation. |
| HR | Leave and approval administration. | Two-stage leave rules remain separate from page access. |
| Contracting / Operations / Sales Cement | Cement and Cement Bidding work in the matching department. | Base Cement roles receive query-type record scope. |
| Director Cement | Director overrides for Cement operations. | Uses the restricted director permission set and currently bypasses Cement query-type filtering. |

Post-tour feedback is a staff-wide read exception: active provisioned staff can
read reports, their photos, and limited JC context. It grants no full JC or
traveller-contact access. Assigned tour managers create entries; authors retain
edit/delete access while assigned; Admin and director roles can moderate.
Guest contacts retain existing traveller permissions and JC scope. See
[post-tour feedback and guest contacts](POST_TOUR_FEEDBACK.md) for the precise
upload, privacy, consent and release rules.

## Permission rules

- `Admin` and `Directors` each receive every current permission.
- `Director Cement` alone uses `DIRECTOR_PERMISSIONS`, computed from all
  permissions minus `manage:staff`, `manage:dropdowns`, and `view:activity`.
- `getRolePermissions` always adds `request:leave`, `view:expenses`, and `create:expenses` for any provisioned staff user with at least one role.
- Cement-scoped base roles (`Sales Cement`, `Contracting Cement`, `Operations Cement`) are limited to Cement and Cement Bidding query types. Admin, Directors, and Director Cement bypass that restriction.
- Do not maintain a second exact permission matrix in prose. Update
  `convex/crm/lib/rolePolicy.ts` first, then the client mirror and parity fixture.

## Assignment and picker access

Assignment helpers are intentionally narrower than raw page access:

| Action | Allowed roles |
| --- | --- |
| Assign contracting on a query | Admin, Directors, Director Cement, Contracting Head, Operations Head |
| Assign ticketing on a query | Admin, Directors, Director Cement, Contracting Head, Operations Head, Head of Ticketing |
| Assign operations on a job card | Admin, Directors, Director Cement, Operations Head |
| Assign ticketing on a job card | Admin, Directors, Director Cement, Head of Ticketing |
| Assign tour managers | Admin, Directors, Director Cement, Operations Head |
| Start or stop a Job Card's tour manager app pilot | Admin, Directors, Director Cement, Operations Head, the Job Card's Operations owner |
| Manage Accounts job-card creator access | Admin, Directors, Director Cement, Accounts Head |
| Create job cards from Accounts | Accounts, Accounts Head, Admin, Directors, Director Cement |

Assigning ticketing on a query also sets the Ticketing SPOC of the Job Cards linked to it. The Contracting Head and the Operations Head reach a Job Card's Ticketing SPOC only that way: the assignment on the Job Card itself refuses them.

Sales users can use the initial Sales query assignment form but cannot perform head/director assignment actions. That is why `listTeamOptions` exists: users with a team-picker permission can load active staff dropdown options without receiving full Team Directory access.

`TEAM_PICKER_PERMISSIONS` currently includes `view:team`, `manage:queries`, `manage:contracting`, `manage:proposals`, `manage:jobCards`, `manage:operations`, `manage:ticketing`, and `manage:leave`.

## Page-access verification

`tools/portal-role-pages-expected.json` documents the expected page-level access
fixture used by portal permission tests. Directors access includes Settings and
Activity because the executable role has all permissions. Director Cement keeps
the operational page set while Settings and Activity remain excluded.

2026-11-05: the sidebar was regrouped into **Me** and **Administration**, and
"Employees on Leave" was renamed "Leave". The fixture did not change, because
every role reaches the same pages as before. Group membership is described in
[`PORTAL_PERMISSIONS_ARCHITECTURE.md`](PORTAL_PERMISSIONS_ARCHITECTURE.md#backend-guards-vs-client-helpers).

`src/lib/portal/rolePermissionsParity.test.js` imports the server policy and
asserts that `src/lib/portal/constants.js` stays in sync for permissions, roles,
director permissions, team-picker permissions, and shared team-role lists.

## Record-level edit rules

Coarse `manage:*` permissions gate API entry points, but proposal/query/job-card mutations also enforce assignment rules:

- **Proposal edit/send** — Contracting SPOC, collaborators, department heads, directors, and the **assigned Ticketing SPOC** on a linked query may edit proposal costing (`canEditProposalRecord` in `convex/crm/lib.ts`). Head of Ticketing has the proposal-management permission needed to work after taking a Ticketing assignment. The existing record guard still requires assigned Ticketing ownership or another existing edit entitlement.
- **Query visibility** — Department heads (including **Accounts Head**) can see queries in their oversight scope. Accounts and Finance still only see confirmed orders unless they are also assigned owners.
- **Job card creation** — Accounts, Accounts Head, director roles (`Admin`, `Directors`, `Director Cement`), and allowlisted Accounts staff may create job cards from confirmed queries.
- **Tour Manager Job Card scope** — A staff member with the Tour Manager role sees a Job Card while they hold an active (`Assigned`) staff assignment on it, recorded in the derived `jobCards.assignedTourManagerStaffIds` (`canSeeJobCardRecord`). Every assigned staff Tour Manager keeps scope on a multi-batch Job Card; deactivating, moving, or removing the assignment removes it. When the named Tour Manager is deactivated, moved or deleted, the most recently updated remaining `Assigned` assignment becomes the named one; the name is blank only when none remain. External and name-only assignments add no staff grant. The legacy name match stays as a narrower fallback (see **Tour Manager name fallback**) until the [assigned Tour Manager backfill](migrations/job-card-assigned-tour-manager-staff-ids.md) is verified on every deployment. The Tour Manager Commercial Files area uses the same rule.

- **Tour Manager traveller group** — When a Job Card is visible only through a Tour Manager grant (`jobCardRecordGrant` returns `"tourManager"`), traveller rows (including contact numbers), visa, ticket and seat rows, the ticketing preview, the tickets, travellers and visas that the home counts or names, and the pax and progress of each departure on the home narrow to the Travel Batches of the caller's own `Assigned` assignments; an assignment with no batch keeps the whole Job Card (`convex/crm/tourManagerGroupScope.ts`). A bell or email about a ticket, or about a departure that is held up, reaches a Head with one group only when a traveller of that group is concerned (`convex/crm/notificationWorkAudience.ts`). Office grants (department, owner, collaborator, linked query) are unchanged, even for a user who also holds the Tour Manager role. Passenger-family exports need an office grant and never count Tour Manager-role permissions.
- **Writing with a one-group grant** — A person who sees a Job Card only as the tour manager of one group saves only in that group, whatever their other roles allow (`convex/crm/tourManagerGroupScope.ts`). The group a record is in now and the group it would go to must both be theirs. Travellers, visa records, tickets, seats, hotels, flight itineraries and spreadsheet rows follow it. A row that names no traveller or group belongs to the whole Job Card and needs the whole Job Card. The rest is refused with `FORBIDDEN`, before anything about the record is said.
  - A PNR names no group. A person with one group changes or deletes only a PNR they made themself, and only while nobody of another group and no ticket or seat without a traveller is on it. They can add a PNR, and put an own traveller on any PNR of the trip. The flight a PNR books must be of the own group, both the one it has and the one it gets; an itinerary without a Travel Batch needs the whole Job Card.
  - A guardian must be of the own group. A guardian who travels in another group stays linked and is not named. A traveller who is the guardian of a minor in another group cannot be deleted or marked as a minor, and two own guardians cannot be set beside one who is not shown; these refusals only say to ask Operations of the trip.
  - In a spreadsheet import only the refused rows fail, all in the same words. The same sheet can be imported again once the person has more of the Job Card: only the refused rows are tried, and saved rows are not saved twice. The preview names only travellers of the own group. Blank details of a PNR they may not change stay blank, and the result says so. The airline a sheet names is still added to the trip's vendors, which name no group. One passport number, or one name with the same phone and birth date, is one traveller on a trip, and a sheet never makes a second one. After the import, guardians are linked only within the own group. A flight import with one refused itinerary saves none of them.
  - Travel Batches, tour manager assignments, the Job Card's owners, collaborators, checklist, own details, traveller feedback links, app pilot, invoices, Finance decisions on its expenses and deletion need the whole Job Card, also for a Head whose Cement role leaves them one group.
  - Files on the Job Card: one group's tour manager adds to the Tour Manager area and changes or deletes only what they added there. The other areas need the whole Job Card. Files of a Query or Proposal follow the rules of that record.
  - One's own expenses, own post-tour feedback and the internal tour report of a trip one leads stay as they are. A reporting manager still reviews the expenses of their own staff.
  - An office grant, or an assignment that names no group, saves as before.
- **Tour Manager name fallback** — The legacy name match needs the Tour Manager role and applies only while the Job Card has no assigned staff Tour Manager. Once `legacyTourManagerNames` is derived, only active name-only assignments match, so an external profile's name never grants scope. Names compare after Unicode and whitespace normalization.
- **Passports** — Staff Workspace passport metadata, scans and previews need an office grant on the Job Card and `view:visa` from a role other than Tour Manager (`canReadPassportInStaffWorkspace`). A Tour Manager reads the scans of their own group in the tour manager app from the day before travel starts to the day after it ends (IST), and each open (a quick preview and then the full scan) writes one `fieldPassportAccessAudit` row. Office roles with passport access can list those reads. Owner decision of 6 Nov 2026; details in [the field API](CITIUS_CONNECT_FIELD_API.md).
- **Spreadsheet exports** — Each sheet needs its own view permission from a role other than Tour Manager, and an office grant on the Job Card (`canViewPassengerKinds` in `convex/crm/passengerKindPolicy.ts`). Passport, visa and passport exceptions sheets need `view:visa`; Traveller Master and insurance sheets need `view:travellers` and `view:visa` together. The insurance and exceptions sheets are export only: no permission imports them. The full table is in [`SPREADSHEET_OPERATIONS.md`](SPREADSHEET_OPERATIONS.md#permissions).
- **Passport check** — Opening a traveller's passport details to check them needs the same authority as opening the scan (`canReadPassportInStaffWorkspace` with `view:visa`), writes a `passport_details_opened` activity entry each time, and counts on the passport download limit (`crm/passportCheck:openPassportCheck`). When the details were read from a scan in Google Drive and the CRM stores none, it also returns that file's Drive id for a link; the CRM gives no access to the file, and Drive checks the person's own Google account. Marking them verified or in need of a correction needs the passport upload authority: `manage:visa` from a role other than Tour Manager and an office grant on the Job Card (`crm/passportCheckActions:decidePassportCheck`). The traveller list gives the check status (`none` where nothing is stored to check) only for travellers whose passport the caller may open; for everyone else, an external tour manager included, it is empty, and the filter is `FORBIDDEN` without office passport read authority. [ADR 0022](adr/0022-passport-details-from-the-scan-and-a-staff-check.md).
- **Passport Name Scan** — Reading names and the other passport fields from a Job Card's Google Drive folder ([ADR 0021](adr/0021-passport-name-scan-from-google-drive.md), [ADR 0022](adr/0022-passport-details-from-the-scan-and-a-staff-check.md)) needs the passport upload authority: an office grant on the Job Card and `manage:visa` from a role other than Tour Manager (`canScanPassportNamesInStaffWorkspace`); external logins are refused. Applying a confirmed name also needs `manage:travellers`, and each row is re-checked against the scan's Job Card. It also saves the other fields, unchecked, when the traveller has none. Only an exact Admin connects or disconnects the CRM Google account (Settings, Integrations).
- **Trip passports**: Dropping passports on a Job Card, settling, undoing, trying again and taking a passport off the trip need the same authority as the Passport Name Scan plus `manage:travellers`; seeing the list, its reasons and the pictures needs office passport read authority. No role or permission is new. The dropper's authority is read again at every step that writes, so work stops when they lose it. A file put into the folder in Drive has no dropper: Drive decided who may put one there. [ADR 0023](adr/0023-a-trips-passports-by-themselves.md).
- **Tour manager app pilot** — Owner decision (director, 7 Nov 2026). The Operations Head, Directors, Director Cement, Admin and the Job Card's own Operations owner start or stop a Job Card's app pilot (`crm/jobCards:setAppPilot`, `canManageAppPilot` in `convex/crm/appPilot.ts`); external logins and everyone else get `FORBIDDEN`, and each change is logged on the Job Card. While it is off (the default, including every Job Card that existed before the switch) the tour manager app sees nothing of the trip: it is left out of `listMyAssignedPage`, field sync pushes, field passports and app expenses (with a `clientRef`) are refused with `APP_PILOT_OFF`, and the shared trip-pack reads refuse it when the app passes `surface: "connect"`. Staff Workspace access for staff and external tour managers does not change. Details: [the field API](CITIUS_CONNECT_FIELD_API.md#per-trip-app-pilot).
- **Traveller app tab** — Reading or changing what travellers see of a trip (day plan, photo, contacts, office announcements, checklist, destination page, feedback from the app) needs `manage:operations` and the whole Job Card, not one group (`requireWholeTrip` in `convex/crm/tourManagerGroupScope.ts`; invite emails and app feedback check the same). Destination pages need `manage:operations`. Hotels follow the Hotel / Rooming rules: a one-group grant reads all of them and changes only its own group's (see **Writing with a one-group grant**). What each part does: [the Traveller app tab](PORTAL_CRM_WORKFLOWS.md#the-traveller-app-tab-on-a-job-card).
- **Field headcounts and announcements** — Any caller with `view:travellers` who can see the Job Card may push headcount stops and announcement records for travellers inside their scope. What they recorded for a group they no longer lead stays as it was. Reading them back in the Staff Workspace needs `view:operations`, `view:travellers` and an office grant.
- **External tour managers** — Owner decision of 7 Nov 2026. The Operations Head, Directors, Director Cement and Admin turn **App and CRM access** on or off on the external profile (`setAppAccess`). On creates or reactivates a `staffUsers` login marked with `externalTourManagerProfileId`; off deactivates it, which refuses every session at once. `getPortalAccess` gives the login the role `Tour Manager` and only `EXTERNAL_TOUR_MANAGER_PERMISSIONS` (`view:jobCards`, `view:travellers`, `view:visa`, `view:ticketing`, `view:expenses`, `create:expenses`, with no baseline leave permission) and `externalTourManager: true`. `jobCardRecordGrant` gives it no office route and no name match: only its own staff-id assignment, narrowed to its group, which also narrows visa, ticket and seat rows. `canReadPassportInStaffWorkspace` refuses it outright, so `view:visa` never opens passport data, and exports stay refused. `requireStaff(ctx)` without a permission refuses it, so staff-wide reads (travel schedule, office check-in) stay closed; `requireStaffSession` admits it only where the endpoint is scoped to the caller or narrows it: post-tour feedback, the internal tour report and traveller responses open for its own assigned trips only. Its expenses are its own trip expenses, approved first by the Job Card's Operations owner, then Finance (owner decision, 7 Nov 2026). On a Job Card that travels in series an external assignment must name its series, and an older batchless one opens no group until a series is set. Its staff id is kept in `jobCards.externalTourManagerStaffIds`, never in `assignedTourManagerStaffIds`, so it never ends a name-only staff Tour Manager's legacy access. The ticket dashboard, the Accounts staff list (`manage:jobCards`) and every document preview except its own expense receipts refuse it. It never appears in the team directory, team pickers, Settings or staff imports, and staff administration cannot edit or remove it. Details: [the field API](CITIUS_CONNECT_FIELD_API.md#external-tour-managers).

## Notification email behavior

Bell notifications are targeted by exact staff, user, or role rows created by the workflow. Staff
records can also carry **Additional email alert roles** in Settings. Portal roles always retain
their standard role-based email alerts; additional roles add email coverage without changing portal
access or bell visibility.

Email recipient lookup expands department notifications to the corresponding head role so operational heads do not miss email when a workflow targets the base department role:

| Notification role | Also emails |
| --- | --- |
| Sales | Sales Head |
| Contracting | Contracting Head |
| Accounts | Accounts Head |
| Operations | Operations Head |
| Ticketing | Head of Ticketing |

Head-targeted notifications do not email the base department role unless that base role is also targeted.

Direct staff email targets do not depend on either role list. Workflows that intentionally need a
bell without email use the explicit no-email target instead of relying on an empty preference list.

Sales query intake is narrower than the base expansion table: new or submitted queries notify the assigned Contracting/Ticketing SPOCs plus the relevant assignment heads. They do not create bell or email alerts for the entire Contracting team.

Query intake copies active Directors and Admin as Management, as required by the Activity Flow. This does not make Director Cement or additional email-alert subscriptions Management. It does not add Management to leave or private-workflow audiences.

Ticket-attention alerts and all eight workflow reminders use exact staff recipients through `notificationWorkAudience.ts`. They select current SPOCs and the relevant heads, with head oversight when no SPOC is assigned. Additional email-alert roles, generic department expansion and saved whole-team reminder settings cannot widen these audiences. The same work-purpose contract rechecks delayed sends and retries. The director review documents each rule under R10 and R13.


Delivery oversight is a separate permission, `view:emailDeliveryStatus`. Department heads, Admin,
Directors, and Director Cement can see privacy-safe queued/retry/sent/exhausted counts in Activity;
recipient addresses and provider response bodies are never exposed. Base department roles do not
inherit this summary surface.

## Travel visibility and traveller feedback

Active staff can view shared travel plans and safe post-tour traveller responses. JC links in travel retain ordinary JC scope. Staff manage their own travel; HR, Operations Head and directors/admins manage others. External tour-manager contacts retain VIEW_TOUR_MANAGERS; Operations Head and directors/admins maintain them and switch a profile's app and CRM access on or off. An external tour manager's own login reaches none of these staff-wide areas. Feedback request creation/revocation requires the whole JC, not one group, plus an existing management permission. Public feedback links grant submission only, without staff, Account or Journey access. See [Team travel](TEAM_TRAVEL.md) and [Traveller feedback](TRAVELER_FEEDBACK.md).


## Structured internal tour reports

The six-section internal report uses the existing assigned Tour Manager policy,
assigned Operations/Operations Cement owner and Operations Head. Existing JC and
Cement scope remains. Directors/Admin alone do not gain preparation rights.
Current preparers and Admin can read drafts; all provisioned active CRM staff
can read submitted report snapshots without full JC/customer access. Only Admin
can archive/restore this new report. Legacy note moderation and traveller
request/consent permissions are unchanged. Submission alerts use actual Directors,
Finance Head function and related Sales/Contracting owners, with no automatic
Admin or team expansion. See [the report contract](POST_TOUR_FEEDBACK.md).

## Deleting a staff member

Settings deletes a staff member only when they own no open work (owner decision, December 2026).
`removeStaff` refuses on the server, by the same list the question shows before Delete
(`convex/crm/staffOpenWork.ts`). The list is worked out when it is asked for, and nothing is handed
over by itself. Admin and Directors delete staff, and each of them can hand over every kind below.

| Blocks while open | Handed over in |
| --- | --- |
| Sales Rep, Contracting SPOC or Ticketing SPOC of a query that is undecided, or confirmed without a Job Card yet, because the Job Card copies its team | Edit query, Assign teams |
| Contracting, Operations or Ticketing SPOC of a Job Card that is not Closed | The Assign forms of the Job Card |
| Sales Rep of the query behind such a Job Card | Edit query |
| SPOC of a travel series that is not Closed, on such a Job Card | Travel in Series column, Edit |
| Tour Manager with an Assigned place on such a Job Card | The tour manager of the trip in Operations: take them off, choose somebody else |
| Expenses and leave requests that wait for their approval | An Admin or Director decides them |
| Reporting manager or Leave head approver of active staff | Edit staff |
| Leave final authority of active staff | Leave workbook tab: upload the leave matrix with another name |

- **Never blocks:** closed, lost and decided records, ticketing that is not required, and fields that
  only say who made, checked, shared or decided something. Neither do duties somebody else can do
  as well: collaborators, the leave copy to HR, and the Job Card creator named on a confirmed query.
- **An owner without an id** counts by name, as in record access. A query made for a Sales Rep who
  has no login yet carries the rep's name and its maker's login, so it is the rep's and not the
  maker's. A name that nobody on the staff has now is an earlier name, and then the login decides.
- **Limits:** a kind is counted to 50 and then says "more than". Only records of the person are read,
  up to 800 confirmed orders, 1000 tour manager places and 200 open records for each duty and status. Past that
  the question and the refusal say that not every record could be looked at, and nobody is deleted.
  Records of other people never count, also when they name their owner without an id.
- **Switching somebody off** in Edit staff is not refused, and their work stays in their name.
- **External tour managers** keep their own rule: their login is managed from their profile.
