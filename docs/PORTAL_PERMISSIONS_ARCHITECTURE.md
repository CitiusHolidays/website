# Portal permissions architecture

This doc explains how Citius Connect authorization is split between backend enforcement, client affordances, and portal page visibility.

## Source files

| Concern | File |
| --- | --- |
| Backend role names, permission strings, and role-to-permission mapping | `convex/crm/lib/rolePolicy.ts` |
| Convex guard facade and shared exports | `convex/crm/lib.ts` |
| Staff access queries and narrow staff pickers | `convex/crm/staff.ts` |
| Query team assignment workflow | `convex/crm/queryTeamAssignment.ts` |
| Client mirror of roles, permissions, nav groups, and role mappings | `src/lib/portal/constants.js` |
| Client permission helpers and UI affordance checks | `src/lib/portal/permissions.js` |
| Portal state and data loading gates | `src/components/portal/usePortalWorkspaceState.ts` |
| Expected page matrix fixture | `tools/portal-role-pages-expected.json` |

When changing role permissions, update the backend source first, then mirror the client constants and the expected page fixture.

## Permission model

`getRolePermissions` unions permissions for every role on a staff user. If the user has any role at all, it also adds baseline staff permissions:

- `request:leave`
- `view:expenses`
- `create:expenses`

Admin and Directors receive every portal permission. `Director Cement`
uses `DIRECTOR_PERMISSIONS`, computed from the full permission list minus:

- `manage:staff`
- `manage:dropdowns`
- `view:activity`

This keeps Director Cement operationally broad without staff/settings
administration or activity-log visibility. Directors remain full-access and
must not be collapsed into that restricted set.

`view:emailDeliveryStatus` is a separate oversight permission. Department heads, Admin, Directors,
and Director Cement can view privacy-safe CRM email delivery summaries; base department roles do
not receive recipient or provider details through this surface.

## Backend guards vs client helpers

Convex guards are authoritative. Client helpers only decide whether to show navigation, buttons, forms, and dropdowns.

Backend guard patterns:

- `requireStaff` authenticates the current staff user and computes portal access.
- `requireAnyPermission` guards functions that can be used by several workflows.
- `requireHeadOrAdmin` is used where department-head authority is the domain rule.
- Specific workflow functions add their own role checks when page-level permissions are too broad.

Client helper patterns:

- `canAccessPage` and `getAccessibleNavGroups` decide page navigation visibility.
  `getAccessibleNavGroups` filters each item and drops a group with no allowed items, so group
  labels and order are presentation only.
- 2026-11-05: the sidebar groups are Overview, **Me** (Notifications, Leave, Travel schedule,
  Office check-in), the work areas, then **Administration** (Team Directory, Event Photo Booth,
  Settings). They replace the old "Admin" and "System" groups, and "Employees on Leave" is now
  "Leave". Item permissions, pages, and URLs did not change.
- The Notifications item and the `activity` route declare `view:emailDeliveryStatus`, but that is
  not the gate. `navItemAllowed`, `canAccessPage`, and `canAccessPortalRoute` open `activity` to
  every allowed staff member. The permission only adds the email-status panel on that page.
- `canAccessPipeline` allows pipeline access from either sales-management or contracting visibility.
- `isDirectorOrAdmin` includes Admin, Directors, and Director Cement.
- `isCementScopedUser` excludes Admin, Directors, and Director Cement before limiting cement users to Cement query types.

## Team pickers

The Team Directory page requires `view:team` and uses `crm.staff.listDirectory`.

Assignment dropdowns should not require full Team Directory access. They use `crm.staff.listTeamOptions`, which returns active staff rows with enough profile fields for selectors and is guarded by `TEAM_PICKER_PERMISSIONS`.

`TEAM_PICKER_PERMISSIONS` includes:

- `view:team`
- `manage:queries`
- `manage:contracting`
- `manage:proposals`
- `manage:jobCards`
- `manage:operations`
- `manage:ticketing`
- `manage:leave`

This is why Sales can populate the initial contracting SPOC dropdown without gaining Team Directory page access.

## Assignment authority

Assignment authority is separate from page access.

| Helper | Allowed by current client rule |
| --- | --- |
| `canAssignContracting` | Admin, Directors, Director Cement, Contracting Head, Operations Head |
| `canAssignQueryTicketing` | Admin, Directors, Director Cement, Head of Ticketing |
| `canHeadAssignQueryTeams` | Admin, Directors, Director Cement, Contracting Head, Operations Head, Head of Ticketing |
| `canAssignOperations` | Admin, Directors, Director Cement, Operations Head |
| `canAssignTicketing` | Admin, Directors, Director Cement, Head of Ticketing |
| `canAssignTourManagers` | Admin, Directors, Director Cement, Operations Head |
| `canManageJobCardCreatorAccess` | Admin, Directors, Director Cement, Accounts Head |

The **Assign teams** form on a query shows its Ticketing SPOC field by `canHeadAssignQueryTeams`, and the server accepts the same roles (`assignQueryTeams` and `assignQueryTicketing`). So the Contracting Head and the Operations Head can assign ticketing on a query, although `canAssignQueryTicketing` alone leaves them out. On a Job Card, `canAssignTicketing` and the server (`assignTicketingOwner`) both leave them out.

Sales, Sales Head, and Sales Cement can use the Sales initial assignment form when they have `manage:queries`, but they are not treated as head/director assigners.

Heads remain selectable in their department's assignment dropdown. Contracting and Operations heads already have their department's work permissions. Head of Ticketing also has `manage:proposals` so a self-assigned Ticketing head can prepare costing. Existing record-level proposal guards remain authoritative. Leave permissions and approval routing are unchanged.

## Tour Manager record scope

Tour Manager Job Card scope is a record rule, not a permission. `canSeeJobCardRecord` grants it
when the actor has the Tour Manager role and `access.staffId` is in
`jobCards.assignedTourManagerStaffIds`, a field derived from active
staff rows in `tourManagerAssignments`. Every assignment write path recomputes it through
`syncJobCardTourManagerVisibility`, so scope does not depend on the latest-wins
`tourManagerName`. The name match remains a legacy fallback until the backfill in
[`migrations/job-card-assigned-tour-manager-staff-ids.md`](migrations/job-card-assigned-tour-manager-staff-ids.md)
is verified. Cement scope still applies first.

## Cement roles

Base cement roles are scoped roles:

- `Sales Cement`
- `Contracting Cement`
- `Operations Cement`

They are limited to Cement and Cement Bidding query types through cement-scope filtering. `Contracting Cement` is also eligible for contracting SPOC selection in query team assignment.

`Director Cement` is a director override role, not a cement-scoped restricted role. It receives director operational permissions and bypasses the cement query-type restriction.

## Page matrix and tests

Keep these tests aligned after authorization changes:

- `src/lib/portal/permissions.test.js`
- `src/lib/portal/zIndex.test.js` when chrome stacking changes
- `tools/portal-role-pages-expected.json`
- Convex workflow tests under `convex/crm/*test.ts`

For Convex API/schema changes, identify the target before `bunx convex codegen`.
For portal permission helper changes, run `bun run test -- <path...>` first,
then broaden to `bun run test` or `bun run check` as described in
[`VERIFICATION.md`](VERIFICATION.md).
