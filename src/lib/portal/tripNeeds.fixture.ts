import { tripSteps as serverSteps, type TripFacts } from "../../../convex/crm/lib/tripSteps";
import type { Departure, TripReader } from "./tripNeeds";

export const TODAY = "2027-01-04";
export const HEAD: TripReader = {
  canChooseTourManager: true,
  canEdit: true,
  canTakePassports: true,
  readsExpiry: true,
  readsPassports: true,
  seesHotels: true,
  seesManagers: true,
  seesPayment: true,
  seesRooming: true,
  seesVisas: true,
};
const NOTHING: TripFacts = {
  active: 0,
  confirmedPax: 38,
  everAdded: 0,
  hasHotel: true,
  hasTourManager: false,
  isEmptyGroup: false,
  mayFillRooms: false,
  mayIssueTickets: false,
  needsTickets: false,
  passportFilesBeingRead: 0,
  passportFilesDoubtful: 0,
  passportFilesFailed: 0,
  passportsAdded: 0,
  passportsCompared: 0,
  passportsExpiring: 0,
  passportsToCorrect: 0,
  passportsWithoutPicture: 0,
  roomToLookAt: 0,
  sheets: [],
  startDate: "2027-02-12",
  visasAsked: 0,
  visasDone: 0,
  visasNeeded: 0,
  visasRefused: 0,
  withoutTicket: 0,
  withRoom: 0,
};
export const EVERYBODY = { active: 38, everAdded: 38, passportsAdded: 38, visasNeeded: 38 };

/** The server's own rules make the steps, so a change there that these words do not follow fails here. */
export function departure(changes: Partial<TripFacts>, more: Partial<Departure> = {}): Departure {
  const facts = { ...NOTHING, ...changes };
  // SAFETY: Made-up ids; nothing here reads a database.
  const jobCardId = "trip1" as Departure["jobCardId"];
  return {
    batchCode: "",
    batchReference: "",
    bookedPax: facts.confirmedPax,
    canAddPassports: true,
    canChangeGroups: true,
    canChangeHotels: true,
    canChangeTripHotels: true,
    canReadPassports: true,
    canSetDates: true,
    childrenToSettle: 0,
    clientName: "Tarang Textiles",
    confirmedPax: facts.confirmedPax,
    counting: false,
    daysToGo: 39,
    destination: "Tbilisi",
    emptyGroup: false,
    endDate: "2027-02-18",
    extraBeds: 0,
    isMine: true,
    isPostponed: false,
    jobCardId,
    jobCode: "JC-1",
    operationsOwnerName: "",
    passportsRunningOut: [],
    passportsRunningOutTotal: 0,
    passportsVisaDeskChecked: [],
    startDate: facts.startDate ?? null,
    status: "Open",
    steps: serverSteps(facts, TODAY),
    tourManagerName: "",
    travelBatchId: null,
    travellers: facts.active,
    trip: null,
    visasOnArrival: 0,
    withoutPassport: [],
    withoutRoom: [],
    ...more,
  };
}
