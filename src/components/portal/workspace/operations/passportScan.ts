import type { PortalPassportTravellerRow } from "../portalViewTypes";

/** For staff who may not open scans in the office. */
export const OPENS_IN_APP = "Opens in the tour manager app during the trip";

/** What the upload action is called: a passport received on paper only lacks its scan. */
export function passportScanUpload(row: PortalPassportTravellerRow) {
  return row.passportStatus === "Received" ? "Upload Scan" : "Upload Passport Scan";
}
