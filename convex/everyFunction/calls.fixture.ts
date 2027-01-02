import type { Value } from "convex/values";
import { api } from "../_generated/api";
import { passportCheckRevision } from "../crm/lib/passportCheckRules";
import { PHONE_MESSAGE_WORDING } from "../lib/phoneMessageWording";
import type { PostTourReportContent } from "../lib/postTourReportContent";
import type { Company } from "./company.fixture";
import { type BackendFunction, inputsFor } from "./everyFunction.fixture";
import { commandId, NOW, TRIP } from "./moment.fixture";
import type { CompanyAtWork } from "./operations.fixture";

export type Inputs = Record<string, Value | undefined>;

const page = { cursor: null, numItems: 25 };

/** What each kind of input means in the made-up company, by its name in the function's arguments. */
export function usualInputs({ ids, orders, staff }: Company) {
  return {
    ...ids,
    airline: "Journey Air",
    amount: 1000,
    amountMinor: 100_000,
    at: NOW,
    body: "The bus leaves at nine.",
    cardAmount: 700,
    category: "Visa",
    city: "Baku",
    clientName: "Second Textiles",
    commandId: commandId(90),
    confirmedPax: 2,
    contactNo: "+919800000009",
    currency: "INR",
    customerName: "Journey Payer",
    customerPhone: "+919800000000",
    day: "2026-12-10",
    destination: "Baku",
    destinations: ["Baku"],
    email: "new-person@citius.test",
    endDate: "2027-01-05",
    expectedAmount: 700,
    expectedRevision: 0,
    fileName: "file.pdf",
    fileSize: 100,
    fiscalYear: "2026-27",
    foodPreference: "Jain",
    fullName: "Meera Iyer",
    invoiceNumber: "INV-2",
    jobCardPageComplete: true,
    label: "Breakfast",
    limit: 10,
    mimeType: "application/pdf",
    name: "New Name",
    notes: "A note",
    paginationOpts: page,
    paidBy: "Company card",
    paxCount: 12,
    phone: "+919800000008",
    pnrCode: "jrny02",
    proposalId: orders.ordered.proposalId,
    proposalRevision: 1,
    queryId: orders.ordered.queryId,
    reason: "Made-up reason",
    referenceDate: "2026-11-12",
    referenceNow: NOW,
    role: "Guide",
    route: "GYD-BOM",
    seatNumber: "14C",
    staffId: staff.Operations,
    startDate: "2027-01-04",
    title: "New title",
    today: "2026-11-12",
    totalSeats: 6,
    visibleJobCardIds: [ids.jobCardId],
    workDate: "2026-11-12",
    ...TRIP,
  };
}

/** The secret every gateway and provider key is set to in these tests. */
export const SECRET = "made-up-secret-for-tests-0123456789";
export const RELEASE = {
  expectedTargetDeployment: "development-integration",
  expectedTargetEnvironment: "development",
  expectedTargetRevision: "0123456789abcdef0123456789abcdef01234567",
};
/** Hashes to the invite the company holds. */
export const INVITE_TOKEN = "t".repeat(43);

export const REPORT: PostTourReportContent = {
  assessment: { learnings: "Book early", rating: 8, repeat: "Yes", status: "Good" },
  closure: {
    additionalCost: "No",
    billing: "Completed",
    budgetVariation: "No",
    pendingDetails: "",
    refundPending: "No",
  },
  highlights: "Old City",
  hits: ["Food / restaurants"],
  issue: "",
  misses: [],
  nextTime: "",
  performance: { handling: 4, itinerary: 4, overall: 4, satisfaction: 5, services: 4 },
  resolution: "",
  suppliers: [
    "Hotel",
    "Restaurant / catering",
    "Transport provider",
    "DMC / local operator",
    "Event venue / production",
    "Airline",
  ].map((category) => ({ category, followUp: "", rating: "na" as const })),
  tour: {
    client: "Journey Textiles",
    destination: "Baku",
    endDate: TRIP.travelEndDate,
    guests: 2,
    programme: "MICE / Corporate",
    startDate: TRIP.travelStartDate,
    tourManager: "Tour Manager",
  },
};
const COMMENTS = {
  food: "",
  hotel: "Clean rooms",
  improvements: "",
  itinerary: "",
  overall: "Lovely",
  whatWentWell: "",
};
const passenger = {
  fullName: "Kiran Das",
  gender: "Male",
  id: "row-1",
  importKey: "row-1",
  importKind: "passenger",
  minorStatus: "adult",
  passport: {},
  sourceRowNumber: 2,
  sourceSheet: "Guests",
  specialRequests: "Aisle seat",
  visaRequired: false,
};
export const FLIGHTS = [
  {
    groupIndex: 0,
    id: "group-1",
    name: "Outbound",
    segments: [
      {
        airline: "Journey Air",
        arriveTime: "14:00",
        dateLabel: "10-Dec-2026",
        departTime: "09:00",
        destination: "GYD",
        flightNumber: "JA 100",
        id: "segment-1",
        importKey: "segment-1",
        origin: "BOM",
        segmentIndex: 0,
        sourceGroupIndex: 0,
        sourceRowNumber: 3,
        sourceSheet: "Flights",
      },
    ],
    sourceSheet: "Flights",
  },
];

/** The calls of Operations, for a trip with passports, rooms and a sheet that stopped. */
function operationsInputs(
  { ids }: Company,
  {
    changeSetId,
    dropId,
    files,
    notedAt,
    rooms: { eachRunId, moved, place, turned },
    runId,
    sheetId,
  }: CompanyAtWork["atWork"]
) {
  const travellerIds = [String(ids.travellerId)];
  const inRoom = { ...place, seenPeople: travellerIds };
  const stranger = { fileId: files.stranger, revision: 1 };
  const taken = { fileId: files.takenOff, revision: 1 };
  const picture = { of: { fileId: files.stranger, kind: "file" } };
  return {
    "crm/openImports:finishSheetAsItIs": { operationId: sheetId },
    "crm/passportCheck:removeVisaDeskCheck": {
      at: notedAt,
      travellerId: ids.plainTravellerId,
    },
    "crm/putBack:putBack": { field: "foodPreference", press: commandId(73), travellerIds },
    "crm/rooms:confirmRoom": inRoom,
    "crm/rooms:letAutomatic": { seenRoom: place.room, travellerId: ids.travellerId },
    "crm/rooms:setRoomKind": { ...inRoom, kind: "Twin" },
    "crm/rooms:takeBackRoomEach": { runId: eachRunId ?? "" },
    "crm/rooms:undoMove": {
      before: moved.before,
      press: moved.press,
      seenRoom: place.room,
      travellerId: ids.travellerId,
    },
    "crm/rooms:undoRoomKind": {
      ...place,
      before: turned.before,
      press: turned.press,
      seenKind: "Single",
    },
    "crm/rooms:undoRun": { runId },
    "crm/settings:undoOperationalChangeSet": {
      ...RELEASE,
      changeSetId,
    },
    "crm/travellers:updateMany": { foodPreference: "Jain", travellerIds },
    "crm/tripPassportActions:getPicture": picture,
    "crm/tripPassportActions:getSmallPicture": picture,
    "crm/tripPassportActions:settlePassport": {
      ...stranger,
      fields: { number: "Z2000002" },
      givenNames: "Meera",
      surname: "Iyer",
      target: { kind: "new", travelBatchId: ids.travelBatchId },
    },
    "crm/tripPassports:endDrop": { dropId },
    "crm/tripPassports:markNotPassport": stranger,
    "crm/tripPassports:notForThisTrip": stranger,
    "crm/tripPassports:openWaiting": { fileId: files.stranger },
    "crm/tripPassports:startDrop": {
      clientDropId: commandId(74),
      fileCount: 2,
      travelBatchId: ids.travelBatchId,
    },
    "crm/tripPassports:tryAgain": { fileId: files.failed },
    "crm/tripPassports:undo": taken,
    "crm/tripSteps:listTrips": { from: "2026-11-01", to: "2027-01-31", today: "2026-11-12" },
    "crm/visa:setMany": { status: "Submitted", travellerIds },
  };
}

/** Calls whose usual inputs do not fit, by function. Everything not named here is usual. */
export function specialInputs(company: Company & Partial<CompanyAtWork>) {
  const { ids, orders, staff } = company;
  const file = { fileName: "loose.pdf", fileSize: 5, mimeType: "application/pdf" };
  const upload = { ...file, storageId: ids.storageId };
  const gateway = { gatewaySecret: SECRET, rateLimitKeyHash: "c".repeat(64) };
  const position = { kind: "not_requested" };
  const offered = {
    proposalId: orders.offered.proposalId,
    queryId: orders.offered.queryId,
  };
  const priced = { proposalId: orders.priced.proposalId, queryId: orders.priced.queryId };
  const preview = { sourceId: ids.fileId, sourceType: "commercialFile" };
  const commercial = {
    category: "workingFile",
    sourceId: orders.ordered.queryId,
    sourceType: "query",
    teamArea: "sales",
  };
  const cover = { jobCardId: ids.jobCardId };
  const away = { tripId: ids.entitlementId, wrongPerson: false };
  const agreement = { phone: "+919800000001", wording: PHONE_MESSAGE_WORDING };
  const scene = {
    artwork: { key: "paris", kind: "bundled" },
    caption: { en: "Paris", hi: "पेरिस" },
    category: "travel",
    id: "paris",
    title: { en: "Paris", hi: "पेरिस" },
    visible: true,
  };
  return {
    "accountDeletion:deleteMyAccount": { confirmation: "DELETE" },
    "aiRuntime:consumeRateLimit": {
      keyHash: "d".repeat(64),
      limit: 5,
      secret: SECRET,
      windowMs: 60_000,
    },
    "aiRuntime:recordTelemetry": { latencyMs: 20, model: "made-up-model", secret: SECRET },
    "authSync:repairAuthLinks": { secret: SECRET },
    "bookings:confirmBookingByOrderId": {
      orderId: "order-pending",
      paidAmount: 30_000_000,
      paidCurrency: "INR",
      paymentId: "payment-2",
      providerEventId: "event-2",
      serverSecret: SECRET,
    },
    "bookings:createPendingBooking": {
      amount: 150_000,
      orderId: "order-new",
      serverSecret: SECRET,
      travelers: 1,
      tripIdentifier: "kailash",
    },
    "bookings:getMyPaymentOrder": { orderId: "order-paid" },
    "bookings:markPaymentFailedByOrderId": {
      orderId: "order-pending",
      paymentId: "payment-3",
      providerEventId: "event-3",
      serverSecret: SECRET,
    },
    "bookings:markRefundedByPaymentId": {
      orderId: "order-paid",
      paymentId: "payment-1",
      refundAmount: 30_000_000,
      refundId: "refund-1",
      serverSecret: SECRET,
    },
    "bookings:prepareCheckout": { travelers: 1, tripIdentifier: "kailash" },
    "crm/approvals:decide": { decisionNote: "Fine", status: "Approved" },
    "crm/callingBoard:forTourManagers": { assignmentIds: [ids.tourManagerId ?? ""], rowLimit: 10 },
    "crm/commercialFileActions:generateUploadUrl": commercial,
    "crm/commercialFileActions:uploadFile": { ...commercial, ...upload },
    "crm/commercialFiles:listForEntryPoint": {
      entityId: orders.ordered.queryId,
      entryPoint: "query",
    },
    "crm/commercialFiles:restoreFile": { fileId: ids.deletedFileId },
    "crm/commercialFiles:restoreProposalHistory": { fileId: ids.oldDocId },
    "crm/commercialRecordChainReads:listForEntryPoint": {
      entityId: orders.ordered.queryId,
      entryPoint: "query",
    },
    "crm/dayPlans:discardDraft": { expectedRevision: 1 },
    "crm/dayPlans:publish": { changeNote: "Later start", expectedRevision: 1 },
    "crm/dayPlans:saveDraft": {
      days: [{ date: TRIP.travelStartDate, stops: [], title: "Rest" }],
      draftId: ids.draftId,
      expectedRevision: 1,
    },
    "crm/destinationGuides:publish": { expectedRevision: 1, shown: true },
    "crm/destinationGuides:saveDraft": {
      content: { intro: "Snow.", matches: ["leh"], sections: [], title: "Leh" },
    },
    "crm/documentPreview:getStatus": preview,
    "crm/documentPreview:retry": preview,
    "crm/documentPreviewActions:getPreviewFile": preview,
    // The other one keeps its receipt for the calls after this one.
    "crm/expenseAttachmentActions:attachProof": { ...upload, expenseId: ids.sentExpenseId },
    "crm/expenseAttachmentActions:getDownloadFile": { attachmentId: ids.expenseProofId },
    "crm/expenseAttachmentActions:getDownloadUrl": { attachmentId: ids.expenseProofId },
    "crm/expenseAttachmentActions:removeProof": { attachmentId: ids.expenseProofId },
    "crm/expenseAttachments:getAttachmentRecord": { attachmentId: ids.expenseProofId },
    "crm/expenseAttachments:startProofUpload": {
      ...file,
      replaces: ids.expenseProofId,
      sha256: "e".repeat(64),
    },
    "crm/externalTourManagerProfiles:create": { email: "guide@guides.test", name: "New Guide" },
    "crm/externalTourManagerProfiles:get": { profileId: ids.externalProfileId },
    "crm/externalTourManagerProfiles:listAssignments": { profileId: ids.externalProfileId },
    "crm/externalTourManagerProfiles:setAppAccess": { profileId: ids.externalProfileId },
    "crm/externalTourManagerProfiles:update": {
      email: "outside@guides.test",
      profileId: ids.externalProfileId,
    },
    "crm/fieldSync:pushHeadcountStop": {
      clientStopId: commandId(70),
      presentTravellerIds: [ids.travellerId],
      startedAt: NOW,
    },
    "crm/fieldSync:recordAnnouncement": {
      clientAnnouncementId: commandId(71),
      recipientTravellerIds: [ids.travellerId],
      seenByTravellerIds: [],
      sharedAt: NOW,
    },
    // Without an amount there is nothing to claim, and that is refused.
    "crm/finance:createExpense": { cardAmount: 700 },
    "crm/finance:decideExpenseFinance": {
      decisionNote: "Paid",
      expenseId: ids.approvedExpenseId,
      status: "Approved",
    },
    "crm/finance:decideExpenseManager": { expenseId: ids.sentExpenseId, status: "Approved" },
    "crm/finance:removeInvoice": { invoiceId: ids.plainInvoiceId },
    // A manager and Finance said yes to this one, and the money is still to come.
    "crm/finance:setExpensePaidBack": { expenseId: ids.paidExpenseId, paidBack: true },
    "crm/finance:updateExpense": { cardAmount: 450, notes: "Two visas" },
    "crm/finance:updateInvoice": { receivedAmount: 5000 },
    "crm/importActions:commitPassengerImport": { rows: [passenger] },
    "crm/importActions:previewPassengerImport": { rows: [passenger] },
    "crm/importActions:startPassengerExport": { exportKind: "rooming" },
    "crm/imports:commitFlightImport": {
      groups: [{ ...FLIGHTS[0], id: "group-2", name: "Return" }],
    },
    "crm/imports:listBookedFlightChanges": { groups: FLIGHTS },
    "crm/inboundQueryIntents:convertToQuery": { queryType: "FIT", travelType: "Domestic Travel" },
    "crm/inboundQueryIntents:handoffSummary": { sinceMs: NOW - 86_400_000 },
    "crm/inboundQueryIntents:submitIntentGateway": {
      ...gateway,
      contactEmail: "second@public.test",
      source: "Website",
      submissionKeyHash: "9".repeat(64),
    },
    "crm/jobCards:assignContractingOwner": { staffId: staff["Contracting Head"] },
    "crm/jobCards:createFromQuery": { queryId: orders.waiting.queryId, roomCount: 1 },
    "crm/jobCards:getDetail": { jobCardId: ids.jobCardId },
    "crm/jobCards:getJobCardIdForTourManagerAssignment": {
      assignmentId: ids.tourManagerId ?? "",
    },
    "crm/jobCards:getListRow": { jobCardId: ids.jobCardId },
    "crm/jobCards:remove": { jobCardId: ids.spareJobCardId },
    "crm/jobCards:update": {
      roomCount: 3,
      travelEndDate: "2026-12-16",
      travelStartDate: "2026-12-11",
    },
    "crm/jobCards:updateStatus": { status: "Ready for Departure" },
    "crm/jobCards:updateTravelBatch": { roomCount: 2 },
    "crm/leave:decide": { decisionNote: "Enjoy", status: "Approved" },
    "crm/leave:update": { endDate: "2026-11-27", reason: "Wedding" },
    "crm/leaveLapse:getClSlLapseStatus": { fiscalYear: "2025-2026" },
    "crm/leaveLapse:runClSlLapse": { fiscalYear: "2025-2026" },
    "crm/navShortcuts:acknowledgeActivity": {
      href: "/portal/activity",
      notificationIds: [ids.salesNoticeId ?? ""],
      viewerKey: staff.Sales,
    },
    "crm/officeAnnouncements:send": {
      clientAnnouncementId: commandId(72),
      expectedRecipientCount: 4,
    },
    "crm/officeAnnouncements:sentTo": { announcementId: ids.sentToAllId },
    "crm/officeCheckInAdmin:saveRule": {
      confirmEnforcement: false,
      expectedVersion: 1,
      geofence: null,
      networks: [{ cidr: "203.0.113.0/24", kind: "office", label: "Pune" }],
      timeZone: "Asia/Kolkata",
    },
    "crm/officeCheckIns:chooseAwayReason": {
      checkInId: ids.awayCheckInId,
      location: {
        accuracyMeters: 20,
        capturedAt: NOW,
        kind: "position",
        latitude: 18.5,
        longitude: 73.8,
      },
      reason: "on_tour",
    },
    "crm/officeCheckIns:clockInViaGateway": { gatewaySecret: SECRET, location: position },
    "crm/officeCheckIns:clockOutViaGateway": { gatewaySecret: SECRET, location: position },
    "crm/officeCheckIns:correctTimes": {
      clockInAt: NOW - 3_600_000,
      clockOutAt: NOW - 1_800_000,
    },
    "crm/officeCheckIns:recordManualEntry": {
      clockInAt: NOW - 86_400_000,
      clockOutAt: NOW - 82_800_000,
      workDate: "2026-11-11",
    },
    "crm/ops:removeManyHotels": { hotelIds: [ids.hotelId] },
    "crm/ops:removeManyTourManagers": { tourManagerIds: [ids.tourManagerId ?? ""] },
    "crm/ops:updateHotel": { city: "Sheki", name: "Journey Lodge" },
    "crm/ops:updateTourManager": { notes: "Speaks Azeri", status: "Assigned" },
    "crm/passport:getPassportMetadata": { travellerId: ids.companionId },
    "crm/passportActions:encryptAndStorePassport": {
      dateOfBirth: "1990-02-03",
      expiryDate: "2031-02-02",
      ...file,
      nationality: "Indian",
      number: "Z0000001",
      tempStorageId: ids.storageId,
    },
    "crm/passportActions:getPassportDocument": { travellerId: ids.companionId },
    "crm/passportActions:getPassportFile": { travellerId: ids.companionId },
    "crm/passportCheck:getPassportChoices": { travellerId: ids.companionId },
    "crm/passportCheck:noteVisaDeskCheck": { travellerId: ids.companionId },
    "crm/passportCheckActions:saveNewPassport": {
      expiryDate: "2036-10-31",
      issueDate: "2026-11-01",
      number: "Z0000009",
      travellerId: ids.companionId,
    },
    "crm/passportCheckActions:savePassportDates": {
      expiryDate: "2027-02-28",
      issueDate: "2017-03-01",
      travellerId: ids.companionId,
    },
    "crm/passportNameScans:startScan": {
      folder: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    },
    "crm/paymentLinkEvents:recordCashfreeLinkEvent": {
      event: {
        amountMinor: 100_000,
        currency: "INR",
        kind: "payment",
        linkId: "link-open",
        orderId: "link-order",
        paymentId: "link-payment",
      },
      serverSecret: SECRET,
    },
    "crm/paymentLinks:getForStaffAction": { id: ids.paymentLinkId, serverSecret: SECRET },
    "crm/paymentLinks:listOutdated": { serverSecret: SECRET },
    "crm/paymentLinks:prepare": {
      clientRequestId: commandId(80),
      customerEmail: "payer@guests.test",
      expiresInDays: 7,
      purpose: "Advance",
      sendEmail: true,
      sendSms: false,
      serverSecret: SECRET,
    },
    "crm/paymentLinks:recordCreated": {
      id: ids.newLinkId,
      serverSecret: SECRET,
      url: "https://payments.example.test/new",
    },
    "crm/paymentLinks:recordCreateFailed": {
      id: ids.newLinkId,
      reason: "refused",
      serverSecret: SECRET,
    },
    "crm/paymentLinks:recordStatus": {
      byStaff: true,
      id: ids.paymentLinkId,
      serverSecret: SECRET,
      status: "cancelled",
    },
    "crm/paymentReview:markChecked": { id: ids.mismatchId, reason: "Asked the bank" },
    "crm/paymentReview:undoCheck": { checkId: ids.mismatchCheckId, id: ids.checkedMismatchId },
    "crm/postTourFeedback:create": { category: "hotel", comment: "Warm welcome" },
    "crm/postTourFeedback:removePhoto": { photoId: ids.teamPhotoId },
    "crm/postTourFeedback:update": { category: "food", comment: "Too spicy" },
    "crm/postTourFeedbackActions:getPhotoDisplay": { photoId: ids.teamPhotoId },
    "crm/postTourFeedbackActions:getPhotoFile": { photoId: ids.teamPhotoId },
    "crm/postTourFeedbackActions:getPhotoThumbnail": { photoId: ids.teamPhotoId },
    "crm/postTourReports:archive": { expectedRevision: 1 },
    "crm/postTourReports:saveDraft": {
      content: { ...REPORT, highlights: "New Town" },
      expectedRevision: 1,
      reportId: ids.reportId,
    },
    "crm/postTourReports:submit": { expectedRevision: 1 },
    "crm/postTourReports:workspace": { reportId: ids.reportId },
    "crm/productionTestLab:runRecipes": { ...RELEASE, recipeIds: ["sacred_bharat_publication"] },
    "crm/proposalAttachmentActions:attachFile": upload,
    "crm/proposalAttachmentActions:attachFinalizedPdf": upload,
    "crm/proposalAttachmentActions:getDownloadFile": { attachmentId: ids.proposalAttachmentId },
    "crm/proposalAttachmentActions:getDownloadUrl": { attachmentId: ids.proposalAttachmentId },
    "crm/proposalAttachmentActions:removeAttachment": { attachmentId: ids.proposalAttachmentId },
    "crm/proposalAttachments:getAttachmentRecord": { attachmentId: ids.proposalAttachmentId },
    "crm/proposals:create": {
      landCostPerPax: 900,
      queryIds: [orders.asked.queryId],
      sellingPrice: 1200,
    },
    "crm/proposals:remove": { proposalId: priced.proposalId },
    "crm/proposals:sendToSales": priced,
    "crm/proposals:update": { proposalId: priced.proposalId, sellingPrice: 2600 },
    "crm/queries:applySalesDecision": {
      ...offered,
      ...TRIP,
      commandId: commandId(91),
      confirmedPax: 2,
      destination: "Baku",
      proposalRevision: 1,
      salesStatus: "Order Confirmed",
    },
    "crm/queries:assignContracting": {
      queryId: orders.asked.queryId,
      staffId: staff["Contracting Head"],
    },
    "crm/queries:assignJobCardCreator": {
      queryId: orders.waiting.queryId,
      staffId: staff.Accounts,
    },
    "crm/queries:assignQueryTeams": {
      contractingStaffId: staff["Contracting Head"],
      queryId: orders.asked.queryId,
    },
    "crm/queries:assignQueryTicketing": {
      queryId: orders.asked.queryId,
      staffId: staff["Head of Ticketing"],
    },
    "crm/queries:moveContractingPipelineStage": {
      ...priced,
      expectedContractingStatus: "Proposal in progress",
    },
    "crm/queries:moveSalesPipelineStage": {
      expectedLeadStage: "Proposal",
      queryId: orders.offered.queryId,
      targetStage: "Negotiation",
    },
    "crm/queries:remove": { queryId: orders.asked.queryId },
    "crm/queries:submitToContracting": { queryId: orders.asked.queryId },
    "crm/queries:travelCalendar": { from: "2026-12-01", to: "2026-12-31" },
    "crm/queries:update": { notes: "Call on Monday", queryId: orders.asked.queryId },
    "crm/queries:updateContractingProgress": {
      contractingLandCost: 950,
      queryId: orders.asked.queryId,
    },
    "crm/queryAttachmentActions:attachFile": upload,
    "crm/queryAttachmentActions:getDownloadFile": { attachmentId: ids.queryAttachmentId },
    "crm/queryAttachmentActions:getDownloadUrl": { attachmentId: ids.queryAttachmentId },
    "crm/queryAttachmentActions:removeAttachment": { attachmentId: ids.queryAttachmentId },
    "crm/queryAttachments:getAttachmentRecord": { attachmentId: ids.queryAttachmentId },
    "crm/savedViews:create": {
      filterState: { status: "Open" },
      pathname: "/portal/finance",
      view: "finance",
    },
    "crm/settings:applyOperationalChangeSet": {
      ...RELEASE,
      changes: [{ expectedRevision: 1, key: "email.crm_workflow", state: "disabled" }],
      restorationAfterMs: null,
    },
    "crm/settings:resolveOperationalControlsForGateway": {
      gatewaySecret: SECRET,
      keys: ["payments.cashfree_payment_links"],
    },
    "crm/settings:undoOperationalChangeSet": { ...RELEASE, changeSetId: ids.changeSetId },
    // Somebody without open work: one who still has any is refused until it is handed over.
    "crm/staff:removeStaff": { staffId: staff["Operations Head"] },
    "crm/staff:setJobCardCreatorAccess": { staffId: staff.Accounts },
    "crm/staff:upsertStaff": { active: true, name: "New Person", roles: ["Sales"] },
    "crm/staffImport:importStaffFromSpreadsheet": {
      employees: [{ email: "sheet@citius.test", name: "Sheet Person", roles: ["Sales"] }],
      secret: SECRET,
    },
    "crm/staffWorkbookUpdates:applyStaffWorkbookUpdates": {
      acceptedEmailNormalized: ["sales@citius.test"],
      rows: [{ email: "sales@citius.test", jobRole: "Senior Sales", name: "Sales" }],
    },
    "crm/staffWorkbookUpdates:previewStaffWorkbookUpdates": {
      rows: [{ email: "sales@citius.test", jobRole: "Senior Sales", name: "Sales" }],
    },
    "crm/tableLayouts:listForTable": { tableId: "queries" },
    "crm/tableLayouts:remove": { id: ids.layoutId },
    "crm/tableLayouts:save": {
      columns: ["client", "stage"],
      hidden: ["client"],
      name: "Mine",
      tableId: "queries",
    },
    "crm/ticketing:assignTicketingOwner": { staffId: staff["Head of Ticketing"] },
    "crm/ticketing:createTicket": { travellerId: ids.companionId },
    "crm/ticketing:removeManyPnrs": { pnrIds: [ids.pnrId] },
    "crm/ticketing:removeManySeatAllocations": { seatAllocationIds: [ids.seatAllocationId] },
    "crm/ticketing:removeManyTickets": { ticketIds: [ids.ticketId] },
    "crm/ticketing:updatePnr": { route: "BOM-DXB-GYD", totalSeats: 5 },
    "crm/ticketing:updateSeatAllocation": { seatNumber: "12C", status: "Held" },
    "crm/ticketing:updateTicket": { seatNumber: "15F", ticketNumber: "T-2" },
    "crm/ticketing:updateTicketStatus": { ticketStatus: "Cancelled" },
    "crm/travelerFeedback:revokeRequest": { requestId: ids.feedbackRequestId },
    "crm/travelerFeedbackActions:createRequest": { publicTripLabel: "Baku in December" },
    "crm/travelerFeedbackActions:getPhotoDisplay": { photoId: ids.travellerPhotoId },
    "crm/travelerFeedbackActions:getPhotoFile": { photoId: ids.travellerPhotoId },
    "crm/travelerFeedbackActions:getPhotoThumbnail": { photoId: ids.travellerPhotoId },
    "crm/travellerChecklists:publish": { expectedRevision: 2 },
    "crm/travellerChecklists:rows": { travellerIds: [ids.travellerId] },
    "crm/travellerChecklists:saveDraft": {
      expectedRevision: 2,
      items: [{ dueDate: null, id: "item-2", kind: "citius", note: null, title: "Visa" }],
    },
    "crm/travellerChecklists:setState": { state: "done", travellerIds: [ids.travellerId] },
    "crm/travellers:create": { contactNo: "+919800000009", email: "meera@guests.test" },
    "crm/travellers:removeMany": { travellerIds: [ids.travellerId] },
    "crm/travellers:update": { foodPreference: "Vegan", specialRequests: "Window seat" },
    "crm/tripPhotoActions:upload": cover,
    "crm/tripPhotos:remove": cover,
    "crm/tripPhotos:setFocus": { ...cover, focus: { x: 0.2, y: 0.3 } },
    "crm/visa:create": { travellerId: ids.plainTravellerId },
    "crm/visa:removeMany": { visaRecordIds: [ids.visaRecordId ?? ""] },
    "crm/visa:updateRecord": { notes: "Biometrics done", status: "Submitted" },
    "crm/visa:updateStatus": { status: "Approved" },
    "crm/workflowNudges:updateRule": { key: "departure_14d_visa_not_ready", thresholdHours: 48 },
    "customerApp:claimInvite": { token: INVITE_TOKEN },
    "customerApp:closeParentalConsentChoice": {
      minorTravellerId: ids.childId,
      requestId: commandId(73),
      seenTurn: 0,
      tripId: ids.entitlementId,
    },
    "customerApp:getMyTrip": { tripId: ids.entitlementId },
    "customerApp:previewInvite": { token: INVITE_TOKEN },
    "customerApp:setMyChecklistItem": { tripId: ids.entitlementId },
    "customerApp:setParentalConsent": {
      minorTravellerId: ids.childId,
      textVersion: "2026-11-07",
      tripId: ids.entitlementId,
    },
    "customerConfirmedTrips:grantConfirmedTripEntitlement": {
      accountHolderProfileId: ids.profileId,
    },
    "customerPayments:getMyPayment": { paymentId: ids.paymentLinkId },
    "customerPayments:getMyPaymentForCheck": { paymentId: ids.paymentLinkId, serverSecret: SECRET },
    "customerPayments:listMyInvoices": { journeyId: ids.organizedId },
    "customerPayments:prepareMyPayment": {
      invoiceId: ids.plainInvoiceId,
      requestId: commandId(92),
      serverSecret: SECRET,
    },
    "customerPhoneAgreements:chooseMine": {
      choice: { channel: "whatsapp", kind: "agree", travellerIds: [ids.travellerId] },
      ...agreement,
    },
    "customerPhoneAgreements:getMine": { phone: agreement.phone },
    "customerPhoneAgreements:recordForTraveller": {
      ...agreement,
      agreedAt: NOW,
      channel: "whatsapp",
      how: "phone_call",
    },
    "customerPhoneAgreements:withdrawForTraveller": {
      how: "phone_call",
      phone: agreement.phone,
    },
    "customerTripAccess:giveBack": { holdId: ids.holdId, reason: "Back again" },
    "customerTripAccess:takeAway": { ...away, reason: "Left the company" },
    "customerTripAccess:whoLosesTrip": away,
    "customerTripFeedback:send": {
      clientFeedbackId: commandId(74),
      comments: COMMENTS,
      tripId: ids.entitlementId,
    },
    "customerTripInviteEmails:send": { clientSendId: commandId(75), expectedRecipientCount: 2 },
    "customerTripInvites:createInvites": {
      invites: [{ tokenHash: "7".repeat(64), travellerId: ids.travellerId }],
    },
    "customerTripReminders:requestCode": { phone: agreement.phone },
    "eventPhotoBooth:recordMetricGateway": {
      ...gateway,
      events: [{ count: 1, event: "visit" }],
    },
    "eventPhotoBooth:saveDraftScenes": { scenes: [scene] },
    "sacredBharat:getPublicPassportBySlug": { slug: "temple-traveller" },
    "sacredBharat:joinGroupByInviteCode": { inviteCode: ids.inviteCode ?? "" },
    "sacredBharat:markTempleVisited": { templeId: "kedarnath" },
    "sacredBharat:mergeGuestProgress": { templeIds: ["kedarnath"] },
    "sacredBharat:toggleWishlistItem": { itemId: "kedarnath", itemType: "temple" },
    "sacredBharat:unmarkTempleVisited": { templeId: "somnath" },
    "sacredBharat:upsertMyPassportProfile": { displayName: "Traveller", slug: "traveller-one" },
    "sacredBharatEditionEvents:getEdition001AttributionMetrics": {
      from: NOW - 86_400_000,
      to: NOW,
    },
    "sacredBharatEditionEvents:recordEdition001EventGateway": {
      event: "edition_restarted",
      eventId: "7".repeat(32),
      gatewaySecret: SECRET,
      playerToken: "8".repeat(24),
      rateLimitKeyHash: "c".repeat(64),
    },
    "trips:createTrip": {
      name: "Somnath",
      priceInr: 40_000,
      priceUsd: 500,
      secret: SECRET,
      slug: "somnath",
    },
    "trips:getTripBySlug": { slug: "kailash" },
    "userProfiles:updateMyProfile": { name: "New Name", phoneNumber: "+919800000007" },
    ...(company.atWork && operationsInputs(company, company.atWork)),
  };
}

/**
 * Second calls of a function whose other answer matters as much: a refusal, a loss, a change of
 * something that was already agreed. Each has its own entry in the record of changes.
 */
/** A second way to read something, where who may read it or what it says hangs on the record. */
export function moreReads({ ids }: Company) {
  const id = "crm/officeAnnouncements:sentTo";
  return [
    { id, inputs: { announcementId: ids.sentToOneId }, when: "it went to chosen travellers" },
    { id, inputs: { announcementId: ids.guideWroteId }, when: "the tour manager wrote it" },
  ];
}

export function moreCalls({ ids, orders, staff }: Company) {
  const sales = { active: true, email: "sales@citius.test", name: "Sales", staffId: staff.Sales };
  const moved = { travelEndDate: "2026-12-20", travelStartDate: "2026-12-16" };
  const paid = { paymentId: "payment-1", serverSecret: SECRET };
  return [
    {
      id: "bookings:confirmBookingByOrderId",
      inputs: { paidAmount: 100 },
      when: "too little was paid",
    },
    {
      id: "bookings:markRefundedByPaymentId",
      inputs: { ...paid, refundAmount: 100, refundId: "refund-2" },
      when: "only a part goes back",
    },
    {
      id: "crm/approvals:decide",
      inputs: { decisionNote: "Too much", status: "Rejected" },
      when: "it says no",
    },
    { id: "crm/approvals:decide", inputs: { status: "Needs Info" }, when: "it asks for more" },
    {
      id: "crm/externalTourManagerProfiles:setAppAccess",
      inputs: { enabled: false },
      when: "it takes the login away",
    },
    {
      id: "crm/finance:decideExpenseFinance",
      inputs: { decisionNote: "No receipt", status: "Rejected" },
      when: "it says no",
    },
    {
      id: "crm/finance:decideExpenseManager",
      inputs: { decisionNote: "Not agreed", status: "Rejected" },
      when: "it says no",
    },
    {
      id: "crm/finance:updateExpense",
      inputs: {
        cardAmount: undefined,
        currency: "USD",
        expenseId: ids.approvedExpenseId,
        notes: undefined,
      },
      when: "an approved one changes currency",
    },
    {
      id: "crm/finance:updateExpense",
      inputs: { cardAmount: 200, expenseId: ids.splitExpenseId, notes: undefined },
      when: "only the card part of a split one changes",
    },
    { id: "crm/finance:updateInvoice", inputs: { receivedAmount: 0 }, when: "nothing came in" },
    {
      id: "crm/inboundQueryIntents:submitIntentGateway",
      inputs: { source: "Citius Concierge" },
      when: "it comes from the concierge",
    },
    { id: "crm/jobCards:update", inputs: moved, when: "the trip moves" },
    { id: "crm/jobCards:updateStatus", inputs: { status: "Closed" }, when: "the trip is over" },
    {
      id: "crm/jobCards:updateTravelBatch",
      inputs: moved,
      when: "one travel series moves",
    },
    { id: "crm/leave:decide", inputs: { status: "Rejected" }, when: "it says no" },
    {
      id: "crm/officeCheckIns:review",
      inputs: { decision: "rejected" },
      when: "it is not accepted",
    },
    {
      id: "crm/ops:updateTourManager",
      inputs: { status: "Inactive" },
      when: "the manager stops",
    },
    {
      id: "crm/paymentLinkEvents:recordCashfreeLinkEvent",
      inputs: { event: { kind: "link_status", linkId: "link-open", status: "expired" } },
      when: "the link expires",
    },
    {
      id: "crm/proposals:update",
      inputs: { proposalId: orders.offered.proposalId, sellingPrice: 2700 },
      when: "Sales already has it",
    },
    {
      id: "crm/queries:applySalesDecision",
      inputs: {
        commandId: undefined,
        confirmedPax: undefined,
        destination: undefined,
        lostReason: "Price",
        proposalId: undefined,
        proposalRevision: undefined,
        salesStatus: "Order Lost",
        travelEndDate: undefined,
        travelStartDate: undefined,
      },
      when: "the order is lost",
    },
    {
      id: "crm/queries:create",
      inputs: { contractingStaffId: staff.Contracting, ticketingScope: "International" },
      when: "flights are needed",
    },
    {
      id: "crm/queries:update",
      inputs: { ...moved, paxCount: 5, queryId: orders.offered.queryId },
      when: "the client changes dates and numbers",
    },
    {
      id: "crm/staff:upsertStaff",
      inputs: { ...sales, roles: ["Sales", "Finance"] },
      when: "somebody gets a second role",
    },
    {
      id: "crm/staff:upsertStaff",
      inputs: { ...sales, active: false, roles: ["Sales"] },
      when: "somebody leaves",
    },
    {
      id: "crm/ticketing:updateTicketStatus",
      inputs: { ticketStatus: "Refund Pending" },
      when: "money must come back",
    },
    {
      id: "crm/travellers:update",
      inputs: { email: "asha.new@guests.test" },
      when: "the email address changes",
    },
    { id: "crm/visa:updateRecord", inputs: { status: "Rejected" }, when: "the visa is refused" },
    {
      id: "crm/tableLayouts:save",
      inputs: { sharedRole: "Sales" },
      when: "it is for a whole role",
    },
    {
      id: "customerTripAccess:takeAway",
      inputs: { wrongPerson: true },
      when: "somebody else opened the invite",
    },
    {
      id: "customerPayments:prepareMyPayment",
      inputs: { invoiceId: ids.invoiceId, serverSecret: SECRET },
      when: "staff already sent links",
    },
    {
      id: "customerPhoneAgreements:chooseMine",
      inputs: { choice: { kind: "stop" } },
      when: "they want no more messages",
    },
  ];
}

/** What the backend reads from its environment, all made up. */
export const ENVIRONMENT = {
  AI_RUNTIME_SECRET: SECRET,
  BETTER_AUTH_SECRET: SECRET,
  CONVEX_SITE_URL: "https://made-up.convex.site",
  ENCRYPTION_KEY: btoa("0".repeat(32)),
  EVENT_PHOTO_BOOTH_GATEWAY_SECRET: SECRET,
  GOOGLE_DRIVE_CLIENT_ID: "made-up-client",
  GOOGLE_DRIVE_CLIENT_SECRET: SECRET,
  INBOUND_INTENT_GATEWAY_SECRET: SECRET,
  MIGRATION_SECRET: SECRET,
  OFFICE_CHECK_IN_GATEWAY_SECRET: SECRET,
  OPERATIONAL_CONTROL_GATEWAY_SECRET: SECRET,
  OPERATIONAL_CONTROL_SOURCE_REVISION: RELEASE.expectedTargetRevision,
  OPERATIONAL_CONTROL_TARGET_ID: RELEASE.expectedTargetDeployment,
  PAYMENT_MUTATION_SECRET: SECRET,
  RESEND_API_KEY: "re_made_up",
  SACRED_BHARAT_EVENT_GATEWAY_SECRET: SECRET,
  SITE_URL: "https://www.citius.test",
  VERCEL_ENV: "development",
};

const STORED = ["storageId", "tempStorageId"];

const PDF = {
  createdAt: NOW,
  createdBy: "https://auth.citius.test|Admin",
  fileName: "own.pdf",
  fileSize: 3,
  mimeType: "application/pdf",
};

/** A passport that ends soon after the trip, with its scan, as Operations upload it. */
export async function givePassport(
  { as, t }: Pick<Company, "as" | "t">,
  travellerId: string,
  number: string,
  expiryDate = "2027-01-31"
) {
  await as("Operations").action(api.crm.passportActions.encryptAndStorePassport, {
    dateOfBirth: "1988-04-05",
    expiryDate,
    fileName: "passport.pdf",
    mimeType: "application/pdf",
    nationality: "Indian",
    number,
    tempStorageId: await t.run((ctx) =>
      ctx.storage.store(new Blob(["passport"], { type: "application/pdf" }))
    ),
    travellerId,
  });
}

/** What the page read with the passport on screen. A save of anything older is refused. */
const PASSPORT_ON_SCREEN = new Set([
  "crm/passportCheck:noteVisaDeskCheck",
  "crm/passportCheckActions:saveNewPassport",
  "crm/passportCheckActions:savePassportDates",
]);
export const passportOnScreen = ({ t }: Company, travellerId: Value | undefined) =>
  t.run(async ({ db }) => {
    const all = await db.query("passportDetails").collect();
    return passportCheckRevision(all.find((each) => each.travellerId === travellerId) ?? null);
  });

/**
 * Files for the calls that delete one. An action is not undone, so without a file of their own
 * everybody after the first would only learn that it is gone, and not whether they may.
 */
export async function ownFile(company: Company, called: BackendFunction): Promise<Inputs> {
  const { ids, orders, t } = company;
  const { proposalId, queryId } = orders.ordered;
  if (called.kind === "action" && PASSPORT_ON_SCREEN.has(called.id)) {
    // The old passport again, for the next person who types its dates or the new one.
    await givePassport(company, String(ids.companionId), "Z0000000");
    return { revision: await passportOnScreen(company, ids.companionId) };
  }
  return await t.run(async ({ db, storage }) => {
    const store = () => storage.store(new Blob(["own"], { type: PDF.mimeType }));
    switch (called.id) {
      case "crm/expenseAttachmentActions:removeProof": {
        const expenseId = db.normalizeId("expenseEntries", ids.expenseId);
        const { fileSize: _unknown, ...file } = PDF;
        const attachmentId = await db.insert("attachments", {
          ...file,
          contentDigest: "own",
          entityId: ids.expenseId,
          entityType: "expense",
          storageId: await store(),
        });
        if (expenseId) {
          const proof = { proofAttachmentId: attachmentId, proofDigest: "own" };
          await db.patch("expenseEntries", expenseId, proof);
        }
        return { attachmentId };
      }
      case "crm/proposalAttachmentActions:removeAttachment": {
        const id = db.normalizeId("proposals", proposalId);
        const file = { ...PDF, storageId: await store() };
        return id
          ? { attachmentId: await db.insert("proposalAttachments", { ...file, proposalId: id }) }
          : {};
      }
      case "crm/queryAttachmentActions:removeAttachment": {
        const id = db.normalizeId("queries", queryId);
        const file = { ...PDF, storageId: await store() };
        return id
          ? { attachmentId: await db.insert("queryAttachments", { ...file, queryId: id }) }
          : {};
      }
      case "crm/proposalAttachmentActions:removeFinalizedPdf": {
        const id = db.normalizeId("proposals", proposalId);
        const files = await db.query("commercialFiles").collect();
        const isCurrent = files.some(
          (file) =>
            file.proposalId === id && file.category === "proposalDoc" && file.lifecycle === "active"
        );
        if (id && !isCurrent) {
          await db.insert("commercialFiles", {
            ...PDF,
            category: "proposalDoc",
            lifecycle: "active",
            proposalId: id,
            queryId: db.normalizeId("queries", queryId) ?? undefined,
            sourceCode: "P-0004",
            sourceId: id,
            sourceLabel: "Journey Textiles",
            sourceType: "proposal",
            storageId: await store(),
            teamArea: "contracting",
            updatedAt: NOW,
            uploaderTeam: "contracting",
          });
        }
        return {};
      }
      default:
        return {};
    }
  });
}

/** What to call it with. A call that uses up a file gets a new one: the backend deletes it. */
export async function freshInputs(company: Company, called: BackendFunction) {
  const special = new Map<string, Inputs>(Object.entries(specialInputs(company))).get(called.id);
  const args = inputsFor(called, usualInputs(company), special ?? {});
  for (const name of STORED.filter((candidate) => candidate in args)) {
    // biome-ignore lint/performance/noAwaitInLoops: a function takes one or the other
    args[name] = await company.t.run((ctx) =>
      ctx.storage.store(new Blob(["loose"], { type: "application/pdf" }))
    );
  }
  return PASSPORT_ON_SCREEN.has(called.id)
    ? { ...args, revision: await passportOnScreen(company, args.travellerId) }
    : args;
}

const DRIVE =
  "Needs a Google account: passportNameScan.convex.integration.ts connects a made-up one";
const PHOTO = "Reads real pixels, which these made-up photos are not";
/** Functions this company cannot use, and the test that does. Keep it short: prefer a record. */
export const NOT_REACHED = new Map([
  ["crm/emailRetry:retry", "Needs an email that failed: emailRetry.convex.integration.ts"],
  [
    "crm/recovery:retryPassportFile",
    "Needs a file that Drive would not delete: recovery.convex.integration.ts",
  ],
  [
    "accountDeletion:deleteMyAccount",
    "Needs a sign-in of the last minutes: accountDeletion.convex.integration.ts",
  ],
  [
    "crm/commercialFileActions:uploadFile",
    "Needs an upload session made just before: commercialFileActions.test.ts",
  ],
  [
    "crm/dayPlans:returnToTripPlan",
    "Needs a published plan of one series: dayPlans.convex.integration.ts",
  ],
  [
    "crm/expenseAttachments:finishProofUpload",
    "Needs a file sent in parts: partUploads.convex.integration.ts",
  ],
  [
    "crm/fieldPassportActions:getFieldPassportFile",
    "Open only around the trip's days: fieldPassportPreview.convex.integration.ts",
  ],
  [
    "crm/passportCheckActions:decidePassportCheck",
    "Needs every passport field: passportCheck.convex.integration.ts",
  ],
  ["crm/passportNameScans:applyNames", DRIVE],
  ["crm/passportNameScans:dismissResult", DRIVE],
  ["crm/passportNameScans:restartScan", DRIVE],
  ["crm/passportNameScans:startScan", DRIVE],
  ["crm/postTourFeedbackActions:getPhotoDisplay", PHOTO],
  [
    "crm/productionTestLab:resumeRun",
    "Needs a run that stopped halfway: operationalControls.convex.integration.ts",
  ],
  ["crm/travelerFeedbackActions:getPhotoDisplay", PHOTO],
  ["crm/tripPhotoActions:upload", "Reads real pixels: tripPhotoUpload.convex.integration.ts"],
  ["crm/workflowNudges:retryNudgeRun", "Needs a failed run: workflowNudges.convex.integration.ts"],
  [
    "customerTripFeedback:send",
    "Open only after the trip: customerTripFeedback.convex.integration.ts",
  ],
  [
    "eventPhotoBoothArtwork:uploadArtwork",
    "Reads real pixels: eventPhotoBooth.convex.integration.ts",
  ],
]);
