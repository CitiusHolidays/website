import { toNumber } from "@/lib/portal/formUtils";
import { allTogether } from "@/lib/portal/recordChanges";
import { NOTHING_CHANGED, saveChanges, withoutBlankChoices } from "./saveChanges";
import { withoutUndefinedValues } from "./shared";

const STAY = allTogether("checkInDate", "checkOutDate");
/** A series belongs to its Job Card, and a chosen tour manager brings their own contact details. */
const TOUR_MANAGER_TOGETHER = {
  jobCardId: ["travelBatchId"],
  staffId: ["email", "name", "phone"],
};
const TRAVEL_BATCH_TOGETHER = {
  ...allTogether("contractingOwnerId", "contractingOwnerName"),
  ...allTogether("operationsOwnerId", "operationsOwnerName"),
  ...allTogether("ticketingOwnerId", "ticketingOwnerName"),
  ...allTogether("travelStartDate", "travelEndDate"),
};
/** Permission holds for the address it was given for, on the evidence written beside it. */
const TRAVELLER_TOGETHER = {
  guardianTravellerIds: ["isMinor"],
  marketingConsent: ["email", "marketingConsentNote"],
  marketingConsentNote: ["email", "marketingConsent"],
  ...allTogether("parentalConsentNote", "parentalConsentReceived"),
};
const TICKET_CHOICES = ["mealPreference", "paymentType", "ticketStatus", "ticketType"];
const TRAVELLER_CHOICES = ["foodPreference", "guestType", "paymentType", "roomType"];

function isMinorFromAgeGroup(ageGroup) {
  if (ageGroup === "minor") {
    return true;
  }
  return ageGroup === "adult" ? false : null;
}

/**
 * Minor status and up to two guardians (ADR 0018). The guardians are sent only when Operations
 * changed them, so saving other fields never discards unmatched spreadsheet guardian names.
 */
export function travellerGuardianPayload(form) {
  const payload = { isMinor: isMinorFromAgeGroup(form.ageGroup) };
  const guardianTravellerIds = [form.guardianTravellerId, form.secondGuardianTravellerId].filter(
    Boolean
  );
  if (
    form.entityId &&
    form.ageGroup === "minor" &&
    guardianTravellerIds.join(",") !== (form.initialGuardianTravellerIds || "")
  ) {
    payload.guardianTravellerIds = guardianTravellerIds;
  }
  return payload;
}

/**
 * Operations' "Parental consent received" mark on a minor (ADR 0018), sent only when Operations
 * changed it, so saving other fields never overwrites a mark recorded meanwhile. A traveller who
 * is no longer a minor sends nothing: the server clears their mark.
 */
export function travellerParentalConsentPayload(form) {
  if (form.ageGroup !== "minor") {
    return {};
  }
  const initiallyReceived = form.initialParentalConsent === "received";
  if (form.parentalConsent !== "received") {
    return initiallyReceived ? { parentalConsentReceived: false } : {};
  }
  const note = form.parentalConsentNote || "";
  if (initiallyReceived && note === (form.initialParentalConsentNote || "")) {
    return {};
  }
  return { parentalConsentNote: note, parentalConsentReceived: true };
}

/**
 * On a saved record an emptied field is sent as "", which removes the saved value, and a field the
 * form does not hold is left out. A new record leaves both out, so the server uses its own default.
 */
function clearable(form, field) {
  const value = form[field]?.trim();
  return form.entityId ? value : value || undefined;
}

function ticketingLinks(form) {
  return { pnrId: clearable(form, "pnrId"), travellerId: clearable(form, "travellerId") };
}

const hotelValues = (form) => ({
  checkInDate: form.checkInDate,
  checkOutDate: form.checkOutDate,
  city: form.city,
  name: form.hotelName,
  specialInstructions: form.notes,
});

const pnrValues = (form) => ({
  airline: form.airline,
  fareType: form.fareType,
  flightGroupId: clearable(form, "flightGroupId"),
  pnrCode: form.pnrCode,
  route: form.route,
  totalSeats: toNumber(form.totalSeats, 1),
});

const seatValues = (form) => ({
  notes: form.notes,
  ...ticketingLinks(form),
  seatNumber: form.seatNumber,
  status: form.seatStatus,
});

const ticketValues = (form) => ({
  cabinClass: form.cabinClass,
  mealPreference: form.foodPreference,
  paymentType: form.paymentType,
  ...ticketingLinks(form),
  seatNumber: form.seatNumber,
  seatPreference: form.seatPreference,
  ticketNumber: form.ticketNumber,
  ticketStatus: form.ticketStatus,
  ticketType: form.ticketType,
});

const travelBatchValues = (form) =>
  withoutUndefinedValues({
    confirmedPax: toNumber(form.confirmedPax, 1),
    contractingOwnerId: clearable(form, "contractingOwnerId"),
    contractingOwnerName: clearable(form, "contractingOwnerName"),
    destination: form.destination,
    operationsOwnerId: clearable(form, "operationsOwnerId"),
    operationsOwnerName: clearable(form, "operationsOwnerName"),
    roomCount: toNumber(form.roomCount, 0),
    status: form.status || undefined,
    ticketingOwnerId: clearable(form, "ticketingOwnerId"),
    ticketingOwnerName: clearable(form, "ticketingOwnerName"),
    tourManagerName: clearable(form, "tourManagerName"),
    travelEndDate: form.travelEndDate,
    travelStartDate: form.travelStartDate,
  });

const travellerValues = (form) => ({
  arrivingEarly: form.arrivingEarly === "Yes",
  biometricAppointmentDate: form.biometricAppointmentDate,
  contactNo: form.contactNo,
  domesticTravelRequired: form.domesticTravelRequired === "Yes",
  email: form.email,
  extensionOfTour: form.extensionOfTour === "Yes",
  foodPreference: form.foodPreference,
  fullName: form.fullName,
  gender: form.gender,
  givenName: form.givenName,
  guestCompanions: form.guestCompanions,
  guestType: form.guestType,
  hotelAllocation: form.hotelAllocation,
  marketingConsent: form.marketingConsent || "not_recorded",
  marketingConsentNote: form.marketingConsentNote || "",
  passportStatus: form.passportStatus,
  paymentType: form.paymentType,
  roomType: form.roomType,
  specialRequests: form.notes,
  surname: form.surname,
  travelBatchId: form.travelBatchId || "",
  travelDate: form.travelDate,
  travelHub: form.travelHub,
  visaRequired: form.visaRequired === "Yes",
  ...travellerGuardianPayload(form),
  ...travellerParentalConsentPayload(form),
});

const visaValues = (form) => ({
  appointmentDate: form.appointmentDate,
  notes: form.notes,
  status: form.visaStatus,
});

const saved = (written) => (written ? undefined : NOTHING_CHANGED);

export function createOperationsModalCommands(deps) {
  const tourManagerValues = (form) => ({
    availabilityDate: form.travelStartDate,
    email: form.staffEmail,
    jobCardId: form.jobCardId || undefined,
    name: form.tourManagerName || deps.team.find((member) => member.id === form.staffId)?.name,
    notes: form.notes,
    phone: form.paidBy,
    reportingInstructions: form.reportingInstructions,
    staffId: form.staffId || undefined,
    travelBatchId: form.travelBatchId || "",
  });
  return {
    hotel: async (form) => {
      if (!form.entityId) {
        await deps.createHotel({ jobCardId: form.jobCardId, ...hotelValues(form) });
        return;
      }
      return saved(
        await saveChanges(form, {
          send: (values) => deps.updateHotel({ hotelId: form.entityId, ...values }),
          together: STAY,
          toValues: hotelValues,
        })
      );
    },
    pnr: async (form) => {
      if (!form.entityId) {
        await deps.createPnr({ jobCardId: form.jobCardId, ...pnrValues(form) });
        return;
      }
      return saved(
        await saveChanges(form, {
          send: (values) => deps.updatePnr({ pnrId: form.entityId, ...values }),
          toValues: pnrValues,
        })
      );
    },
    seat: async (form) => {
      if (!form.entityId) {
        await deps.saveSeat({ jobCardId: form.jobCardId, ...seatValues(form) });
        return;
      }
      return saved(
        await saveChanges(form, {
          choices: ["status"],
          send: (values) =>
            deps.updateSeatAllocation({ seatAllocationId: form.entityId, ...values }),
          toValues: seatValues,
        })
      );
    },
    ticket: async (form) => {
      if (!form.entityId) {
        await deps.createTicket({
          jobCardId: form.jobCardId,
          ...withoutBlankChoices(ticketValues(form), TICKET_CHOICES),
        });
        return;
      }
      return saved(
        await saveChanges(form, {
          choices: TICKET_CHOICES,
          send: (values) => deps.updateTicket({ ticketId: form.entityId, ...values }),
          toValues: ticketValues,
        })
      );
    },
    tourManager: async (form) => {
      if (!form.entityId) {
        await deps.createTourManager(tourManagerValues(form));
        return;
      }
      return saved(
        await saveChanges(form, {
          send: (values) => deps.updateTourManager({ ...values, tourManagerId: form.entityId }),
          together: TOUR_MANAGER_TOGETHER,
          toValues: tourManagerValues,
        })
      );
    },
    travelBatch: async (form) => {
      if (!form.entityId) {
        await deps.createTravelBatch({ jobCardId: form.jobCardId, ...travelBatchValues(form) });
        return;
      }
      return saved(
        await saveChanges(form, {
          send: (values) => deps.updateTravelBatch({ travelBatchId: form.entityId, ...values }),
          together: TRAVEL_BATCH_TOGETHER,
          toValues: travelBatchValues,
        })
      );
    },
    traveller: async (form) => {
      if (!form.entityId) {
        await deps.createTraveller({
          jobCardId: form.jobCardId,
          ...withoutBlankChoices(travellerValues(form), TRAVELLER_CHOICES),
        });
        return;
      }
      return saved(
        await saveChanges(form, {
          choices: TRAVELLER_CHOICES,
          // Guardians and the consent mark are in `travellerValues` only once they changed.
          openedValues: {
            guardianTravellerIds: (form.initialGuardianTravellerIds || "")
              .split(",")
              .filter(Boolean),
            parentalConsentNote: form.initialParentalConsentNote || "",
            parentalConsentReceived: form.initialParentalConsent === "received",
          },
          send: (values) => deps.updateTraveller({ travellerId: form.entityId, ...values }),
          together: TRAVELLER_TOGETHER,
          toValues: travellerValues,
        })
      );
    },
    visa: async (form) =>
      saved(
        await saveChanges(form, {
          choices: ["status"],
          send: (values) => deps.updateVisaRecord({ ...values, visaRecordId: form.visaRecordId }),
          toValues: visaValues,
        })
      ),
    visa_create: async (form) =>
      await deps.createVisa({ status: form.visaStatus, travellerId: form.travellerId }),
  };
}
