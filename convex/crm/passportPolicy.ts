import type { JobCardRecordGrant } from "./lib/recordScope";
import { getRolePermissions, PERMISSIONS } from "./lib/rolePolicy";
import type { PortalAccess } from "./lib/staffAccess";

const TOUR_MANAGER_ROLE = "Tour Manager";

/** True when a role other than Tour Manager grants the permission. */
export function holdsPermissionOutsideTourManagerRole(
  roles: readonly string[],
  permission: string
) {
  return getRolePermissions(roles.filter((role) => role !== TOUR_MANAGER_ROLE)).includes(
    permission
  );
}

/**
 * Whether the caller could open some passport in the Staff Workspace, before any Job Card is
 * known. Each record still needs `canReadPassportInStaffWorkspace`.
 */
export function holdsPassportReadAuthority(
  access: Pick<PortalAccess, "externalTourManager" | "roles">
) {
  return (
    access.externalTourManager !== true &&
    holdsPermissionOutsideTourManagerRole(access.roles, PERMISSIONS.VIEW_VISA)
  );
}

/**
 * Staff Workspace passport scans and metadata need two things: office access to the Job Card
 * and passport read authority from an office role. The Tour Manager role alone never opens a
 * passport in the CRM (owner decision, 6 Nov 2026). Tour managers read their own group's
 * passports from the field through `crm/fieldPassportActions`, inside the trip window.
 */
export function canReadPassportInStaffWorkspace(
  access: Pick<PortalAccess, "externalTourManager" | "roles">,
  grant: JobCardRecordGrant | null
) {
  // An external tour manager's login never reads passport data in the CRM, whatever it holds.
  return grant === "office" && holdsPassportReadAuthority(access);
}

/**
 * The Passport Name Scan reads passports from Google Drive for one Job Card, so it needs the
 * same authority as uploading a passport there: office access to the Job Card and passport write
 * authority (`manage:visa`) from an office role. The Tour Manager role and an external tour
 * manager's login are refused whatever else they hold.
 */
export function canScanPassportNamesInStaffWorkspace(
  access: Pick<PortalAccess, "externalTourManager" | "roles">,
  grant: JobCardRecordGrant | null
) {
  if (access.externalTourManager === true) {
    return false;
  }
  return (
    grant === "office" &&
    holdsPermissionOutsideTourManagerRole(access.roles, PERMISSIONS.MANAGE_VISA)
  );
}

/**
 * A Job Card reads passport names from one Drive folder, bound at its first scan. Moving the Job
 * Card to a different folder is an Admin or Operations Head decision, on top of the scan authority
 * itself, so a mistyped or reused link cannot quietly pull another trip's passports in.
 */
export function canRebindPassportScanFolder(
  access: Pick<PortalAccess, "externalTourManager" | "roles">,
  grant: JobCardRecordGrant | null
) {
  return (
    canScanPassportNamesInStaffWorkspace(access, grant) &&
    (access.roles.includes("Admin") || access.roles.includes("Operations Head"))
  );
}

/**
 * The field passport audit log (who opened which passport in the app) is read only by the
 * Operations Head and Admin (director decision, 7 Nov 2026), with office access to the Job Card.
 * A Director, an Operations executive or any other passport reader is refused.
 */
export function canReadFieldPassportAccessLog(
  access: Pick<PortalAccess, "externalTourManager" | "roles">,
  grant: JobCardRecordGrant | null
) {
  return (
    access.externalTourManager !== true &&
    grant === "office" &&
    (access.roles.includes("Admin") || access.roles.includes("Operations Head"))
  );
}

/**
 * Passport expiry dates are wider than scans: Ticketing needs them to book and check fares
 * (owner decision, 7 Nov 2026), so visa or ticketing read authority from an office role is
 * enough. Scans and numbers still need `canReadPassportInStaffWorkspace`.
 */
export function holdsPassportExpiryAuthority(roles: readonly string[]) {
  return (
    holdsPermissionOutsideTourManagerRole(roles, PERMISSIONS.VIEW_VISA) ||
    holdsPermissionOutsideTourManagerRole(roles, PERMISSIONS.VIEW_TICKETING)
  );
}

export function canReadPassportExpiryInStaffWorkspace(
  access: Pick<PortalAccess, "externalTourManager" | "roles">,
  grant: JobCardRecordGrant | null
) {
  return (
    access.externalTourManager !== true &&
    grant === "office" &&
    holdsPassportExpiryAuthority(access.roles)
  );
}
