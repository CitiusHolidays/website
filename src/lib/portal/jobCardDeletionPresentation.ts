const JOB_CARD_DELETION_STAGE_LABELS = {
  additionalServices: "Additional services",
  checklistTasks: "Checklist tasks",
  complete: "Complete",
  customerTripMaps: "Trip maps",
  customerTripMapUses: "Trip map counts",
  customerTripMapWants: "Trip map requests",
  eventFlows: "Event flows",
  expenseEntries: "Expenses",
  finishingDescendants: "Finishing cleanup",
  flightGroups: "Flight groups",
  flightSegments: "Flight segments",
  hotels: "Hotels",
  invoices: "Invoices",
  itineraries: "Itineraries",
  passportDetails: "Passport details",
  pnrs: "PNRs",
  postTourReports: "Post-tour report",
  roomingListEntries: "Rooming list",
  seatAllocations: "Seat allocations",
  tickets: "Tickets",
  tourManagerAssignments: "Tour managers",
  travelBatches: "Travel in Series",
  travellerChecklistStates: "Traveller checklist ticks",
  travellerChecklists: "Traveller checklist",
  travellers: "Travellers",
  tripContacts: "Trip contacts",
  tripPhotos: "Trip photos",
  vendors: "Vendors",
  visaRecords: "Visa records",
} satisfies Record<string, string>;

export function humanizeJobCardDeletionStage(stage: string) {
  if (hasOwnKey(JOB_CARD_DELETION_STAGE_LABELS, stage)) {
    return JOB_CARD_DELETION_STAGE_LABELS[stage];
  }
  const spaced = stage.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function formatJobCardDeletionCount(deletedCount: number) {
  const count = Math.max(0, deletedCount);
  return `${count} record${count === 1 ? "" : "s"} removed`;
}

import { hasOwnKey } from "../runtimeValues";
