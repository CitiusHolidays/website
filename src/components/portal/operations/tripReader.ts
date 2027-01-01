import type { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import {
  canAssignTourManagers,
  canScanPassportNamesInWorkspace,
  canViewPassportExpiryInWorkspace,
  canViewPassportScansInWorkspace,
  hasPermission,
} from "@/lib/portal/permissions";
import type { TripReader } from "@/lib/portal/tripNeeds";

type Access = ReturnType<typeof usePortalServerAccess>;

/** What somebody may do and read in Operations, from their permissions alone. */
export function tripReaderOf(
  access: Access,
  canTakePassports: boolean,
  readingOff = false
): TripReader {
  return {
    canChooseTourManager: canAssignTourManagers(access),
    canEdit: hasPermission(access, P.MANAGE_TRAVELLERS) && canScanPassportNamesInWorkspace(access),
    canTakePassports,
    readingOff,
    readsExpiry: canViewPassportExpiryInWorkspace(access),
    readsPassports: canViewPassportScansInWorkspace(access),
    seesHotels: hasPermission(access, P.VIEW_OPERATIONS),
    seesManagers: hasPermission(access, P.VIEW_TOUR_MANAGERS),
    seesPayment: hasPermission(access, P.MANAGE_TRAVELLERS),
    seesRooming:
      hasPermission(access, P.VIEW_OPERATIONS) || hasPermission(access, P.MANAGE_TRAVELLERS),
    seesVisas: hasPermission(access, P.VIEW_VISA),
  };
}
