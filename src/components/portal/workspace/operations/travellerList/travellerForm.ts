import type { PortalTravellerListRow } from "../../portalViewTypes";

function ageGroupFormValue(isMinor: boolean | null | undefined) {
  if (isMinor === true) {
    return "minor";
  }
  return isMinor === false ? "adult" : "";
}

/** Operations' parental consent mark (ADR 0018), shown and edited for minors only. */
function parentalConsentFormFields(row: PortalTravellerListRow) {
  const consent = row.isMinor ? row.parentalConsent : null;
  return {
    initialParentalConsent: consent ? "received" : "pending",
    initialParentalConsentNote: consent?.note ?? "",
    parentalConsent: consent ? "received" : "pending",
    parentalConsentNote: consent?.note ?? "",
    parentalConsentReceivedAt: consent ? new Date(consent.receivedAt).toISOString() : "",
    parentalConsentRecordedByName: consent?.recordedByName ?? "",
  };
}

function guardianFormFields(row: PortalTravellerListRow) {
  const guardianIds = (row.guardians ?? []).map((guardian) => String(guardian.id));
  return {
    ageGroup: ageGroupFormValue(row.isMinor),
    guardianTravellerId: guardianIds[0] ?? "",
    initialGuardianTravellerIds: guardianIds.join(","),
    secondGuardianTravellerId: guardianIds[1] ?? "",
  };
}

/** What a row and its open record put into the edit form. */
export function travellerFormFields(row: PortalTravellerListRow) {
  return {
    ...guardianFormFields(row),
    ...parentalConsentFormFields(row),
    _linkedRecordId: row.jobCardId,
    _linkedRecordLabel: row.jobCode,
    _savedTravelBatch: { id: row.travelBatchId || "", label: row.travelBatchReference || "" },
    arrivingEarly: row.arrivingEarly ? "Yes" : "No",
    biometricAppointmentDate: row.biometricAppointmentDate,
    contactNo: row.contactNo || "",
    domesticTravelRequired: row.domesticTravelRequired ? "Yes" : "No",
    email: row.email || "",
    entityId: String(row.id),
    extensionOfTour: row.extensionOfTour ? "Yes" : "No",
    foodPreference: row.foodPreference,
    fullName: row.fullName,
    gender: row.gender || "",
    givenName: row.givenName || "",
    guestCompanions: row.guestCompanions,
    guestType: row.guestType,
    hotelAllocation: row.hotelAllocation,
    jobCardId: row.jobCardId,
    marketingConsent: row.marketingConsent || "not_recorded",
    marketingConsentNote: row.marketingConsentNote || "",
    notes: row.specialRequests || "",
    passportStatus: row.passportStatus,
    paymentType: row.paymentType,
    roomType: row.roomType,
    surname: row.surname || "",
    travelBatchId: row.travelBatchId || "",
    travelDate: row.travelDate,
    travelHub: row.travelHub,
    visaRequired: row.visaRequired ? "Yes" : "No",
  };
}
