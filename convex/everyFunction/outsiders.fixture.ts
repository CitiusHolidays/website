import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { hashTripInviteToken } from "../lib/customerTripInvites";
import { INVITE_TOKEN } from "./calls.fixture";
import { commandId } from "./moment.fixture";

/** Records that reach the backend from outside the Staff Workspace: customers, files, payments. */
export async function fileOutsiders(
  ctx: MutationCtx & { storage: { store: (blob: Blob) => Promise<Id<"_storage">> } },
  {
    account,
    admin,
    askedQueryId,
    expenseId,
    invoiceId,
    jobCardId,
    now,
    organizer,
    proposalId,
    queryId,
    tourManager,
    travelBatchId,
    travellerId,
  }: {
    account: { email: string; id: string };
    admin: { account: string; id: Id<"staffUsers"> };
    askedQueryId: Id<"queries">;
    expenseId: Id<"expenseEntries">;
    invoiceId: Id<"invoices">;
    jobCardId: Id<"jobCards">;
    now: number;
    organizer: { email: string; id: string };
    proposalId: Id<"proposals">;
    queryId: Id<"queries">;
    tourManager: { account: string; id: Id<"staffUsers"> };
    travelBatchId: Id<"travelBatches">;
    travellerId: Id<"travellers">;
  }
) {
  const { db, storage } = ctx;
  const stored = (name: string, type = "application/pdf") =>
    storage.store(new Blob([name], { type }));
  const file = { createdAt: now, createdBy: admin.account, fileName: "file.pdf", fileSize: 4 };
  const pdf = { ...file, mimeType: "application/pdf" };
  const jpeg = { ...file, fileName: "photo.jpg", mimeType: "image/jpeg" };

  const commercial = async (
    lifecycle: "active" | "deleted" | "history",
    category: "proposalDoc" | "workingFile"
  ) =>
    await db.insert("commercialFiles", {
      ...pdf,
      category,
      lifecycle,
      priorLifecycle: lifecycle === "deleted" ? "active" : undefined,
      proposalId,
      purgeAfter: lifecycle === "deleted" ? now + 86_400_000 : undefined,
      queryId,
      sourceCode: "P-0004",
      sourceId: proposalId,
      sourceLabel: "Journey Textiles",
      sourceType: "proposal",
      storageId: await stored(`${lifecycle} ${category}`),
      teamArea: "contracting",
      updatedAt: now,
      uploaderTeam: "contracting",
    });
  const fileId = await commercial("active", "workingFile");
  const deletedFileId = await commercial("deleted", "workingFile");
  const currentDocId = await commercial("active", "proposalDoc");
  const oldDocId = await commercial("history", "proposalDoc");

  const expenseProofId = await db.insert("attachments", {
    contentDigest: "digest",
    createdAt: now,
    createdBy: admin.account,
    entityId: expenseId,
    entityType: "expense",
    fileName: "receipt.pdf",
    mimeType: "application/pdf",
    storageId: await stored("receipt"),
  });
  await db.patch("expenseEntries", expenseId, {
    proofAttachmentId: expenseProofId,
    proofDigest: "digest",
  });
  // On an order that can be deleted, and in no list of files that can be restored.
  await db.insert("queryAttachments", {
    ...pdf,
    queryId: askedQueryId,
    storageId: await stored("asked"),
  });
  const queryAttachmentId = await db.insert("queryAttachments", {
    ...pdf,
    queryId,
    storageId: await stored("query"),
  });
  const proposalAttachmentId = await db.insert("proposalAttachments", {
    ...pdf,
    proposalId,
    storageId: await stored("proposal"),
  });

  const feedbackId = await db.insert("postTourFeedback", {
    authorAuthUserId: tourManager.account,
    authorName: "Tour Manager",
    authorStaffId: tourManager.id,
    category: "hotel",
    comment: "Rooms were ready late.",
    createdAt: now,
    jobCardId,
    updatedAt: now,
    vendorName: "Journey Hotel",
    vendorRating: 3,
  });
  const teamPhotoId = await db.insert("postTourFeedbackPhotos", {
    createdAt: now,
    feedbackId,
    fileName: jpeg.fileName,
    fileSize: 4,
    jobCardId,
    mimeType: jpeg.mimeType,
    storageId: await stored("team photo", jpeg.mimeType),
    thumbnailStorageId: await stored("team thumbnail", jpeg.mimeType),
    uploadedBy: tourManager.account,
  });
  const feedbackRequestId = await db.insert("travelerFeedbackRequests", {
    createdAt: now,
    createdBy: admin.account,
    createdByStaffId: admin.id,
    expiresAt: now + 30 * 86_400_000,
    jobCardId,
    publicTripLabel: "Baku in December",
    responseCount: 1,
    tokenHash: "f".repeat(64),
  });
  const responseId = await db.insert("travelerFeedbackResponses", {
    comments: {
      food: "",
      hotel: "Good beds",
      improvements: "",
      itinerary: "",
      overall: "Happy",
      whatWentWell: "",
    },
    createdAt: now,
    jobCardId,
    payloadHash: "payload",
    photoCount: 1,
    requestId: feedbackRequestId,
    respondentEmail: "asha@guests.test",
    respondentName: "Asha Rao",
    responseTokenHash: "response",
  });
  const travellerPhotoId = await db.insert("travelerFeedbackPhotos", {
    category: "hotel",
    createdAt: now,
    fileName: jpeg.fileName,
    fileSize: 4,
    jobCardId,
    mimeType: jpeg.mimeType,
    requestId: feedbackRequestId,
    responseId,
    storageId: await stored("traveller photo", jpeg.mimeType),
    thumbnailStorageId: await stored("traveller thumbnail", jpeg.mimeType),
  });

  const profileId = await db.insert("userProfiles", {
    authUserId: account.id,
    createdAt: now,
    email: account.email,
    emailNormalized: account.email,
    name: "Customer",
    phoneNumber: "+919800000001",
    updatedAt: now,
  });
  const organizerProfileId = await db.insert("userProfiles", {
    authUserId: organizer.id,
    createdAt: now,
    email: organizer.email,
    emailNormalized: organizer.email,
    name: "Organizer",
    phoneNumber: "+919800000005",
    updatedAt: now,
  });
  const organizedId = await db.insert("customerJourneyEntitlements", {
    accountHolderProfileId: organizerProfileId,
    authUserId: organizer.id,
    capabilities: ["view_confirmed_trip"],
    createdAt: now,
    grantedByStaffId: admin.id,
    jobCardId,
    role: "organizer",
    source: "crm_operator_grant",
    updatedAt: now,
  });
  const publicTripId = await db.insert("trips", {
    availableSeats: 8,
    createdAt: now,
    endDate: "2027-05-12",
    isActive: true,
    name: "Kailash",
    priceInr: 150_000,
    priceUsd: 1900,
    slug: "kailash",
    startDate: "2027-05-01",
    totalSeats: 10,
    updatedAt: now,
  });
  const book = (order: string, status: "confirmed" | "pending", payment: string) =>
    db.insert("bookings", {
      confirmedAt: status === "confirmed" ? now : undefined,
      createdAt: now,
      currency: "INR",
      inventoryDebitedAt: status === "confirmed" ? now : undefined,
      paymentProvider: "cashfree",
      razorpayOrderId: order,
      razorpayPaymentId: payment,
      status,
      totalAmount: 30_000_000,
      travelers: 2,
      tripId: publicTripId,
      updatedAt: now,
      userId: account.id,
    });
  const bookingId = await book("order-paid", "confirmed", "payment-1");
  await book("order-pending", "pending", "");
  // Two payments of too little. Somebody has looked at the second one already.
  const paidTooLittle = async (order: string) => {
    const id = await book(order, "pending", "");
    const paymentId = `payment-${order}`;
    await db.patch("bookings", id, {
      paymentCases: [
        {
          detectedAt: now,
          expectedAmount: 30_000_000,
          expectedCurrency: "INR",
          paidAmount: 100_000,
          paidCurrency: "INR",
          paymentId,
          providerEventId: `event-${order}`,
          reason: "amount_mismatch",
          refundedAmount: 0,
        },
      ],
    });
    // The job notes where it found something, and the page reads the rows from there.
    await db.insert("paymentReviewFinds", { lookedAt: now, source: `booking:${id}` });
    return `booking:${id}:amount_mismatch:0:${paymentId}`;
  };
  const mismatchId = await paidTooLittle("order-short");
  const checkedMismatchId = await paidTooLittle("order-seen");
  const mismatchCheckId = await db.insert("paymentReviewChecks", {
    checkedAt: now,
    checkedByName: "Admin",
    checkedByStaffId: admin.id,
    reason: "Asked the customer",
    rowId: checkedMismatchId,
  });
  /** A trip taken away from somebody Sales let in. */
  const holdId = await db.insert("customerTripAccessHolds", {
    authUserIds: ["https://auth.citius.test|Former Customer"],
    emails: ["former-customer@citius.test"],
    endedTripIds: [],
    jobCardId,
    letInBySales: true,
    takenAt: now,
    takenByName: "Admin",
    takenByStaffId: admin.id,
    takenReason: "Left the company",
  });
  const layoutId = await db.insert("portalTableLayouts", {
    columns: ["client", "stage"],
    createdAt: now,
    createdBy: admin.account,
    hidden: ["stage"],
    name: "Short list",
    sharedRole: "Sales",
    tableId: "queries",
    updatedAt: now,
  });
  const entitlementId = await db.insert("customerJourneyEntitlements", {
    accountHolderProfileId: profileId,
    authUserId: account.id,
    capabilities: ["view_confirmed_trip"],
    createdAt: now,
    grantedByStaffId: admin.id,
    jobCardId,
    role: "traveller",
    source: "trip_invite",
    travellerId,
    updatedAt: now,
  });
  const inviteId = await db.insert("customerTripInvites", {
    channel: "link",
    createdAt: now,
    createdByName: "Operations",
    createdByStaffId: admin.id,
    expiresAt: now + 14 * 86_400_000,
    jobCardId,
    status: "pending",
    tokenHash: await hashTripInviteToken(INVITE_TOKEN),
    travellerId,
    updatedAt: now,
  });

  const link = (linkId: string, status: "active" | "creating") =>
    db.insert("paymentLinks", {
      amountMinor: 100_000,
      clientRequestId: linkId,
      createAttempts: 1,
      createdAt: now,
      createdByName: "Admin",
      createdByStaffId: admin.id,
      customerName: "Journey Payer",
      expiresAt: now + 7 * 86_400_000,
      idempotencyKey: linkId,
      invoiceId,
      jobCardId,
      lastAttemptAt: now,
      linkId,
      notifyEmail: false,
      notifySms: false,
      phoneEnding: "0000",
      purpose: "Advance",
      receivedMinor: 0,
      refundedMinor: 0,
      status,
      updatedAt: now,
      url: status === "active" ? "https://payments.example.test/open" : undefined,
    });
  const newLinkId = await link("link-new", "creating");
  const paymentLinkId = await link("link-open", "active");
  const exported = async (number: number, state: "completed" | "failed", expiresAt: number) =>
    await db.insert("passengerExportOperations", {
      attemptCount: 1,
      commandId: commandId(number),
      completedAt: now,
      expiresAt,
      exportKind: "visa",
      fileName: `${state}.xlsx`,
      initiatedBy: admin.account,
      initiatedByStaffId: admin.id,
      jobCardId,
      rowsProcessed: 2,
      startedAt: now,
      status: state,
      storageId: await stored(`sheet ${number}`),
      updatedAt: now,
    });
  const operationId = await exported(50, "completed", now + 3_600_000);
  await exported(51, "completed", now - 3_600_000);
  await exported(52, "failed", now - 3_600_000);
  const photo = async (owner: {
    jobCardId?: Id<"jobCards">;
    travelBatchId?: Id<"travelBatches">;
  }) =>
    await db.insert("tripPhotos", {
      createdAt: now,
      createdBy: admin.account,
      focus: { x: 0.5, y: 0.5 },
      height: 100,
      placeholder: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
      publicId: "public-photo",
      storageId: await stored("cover", jpeg.mimeType),
      updatedAt: now,
      width: 200,
      ...owner,
    });
  await photo({ jobCardId });
  return {
    bookingId,
    checkedMismatchId,
    currentDocId,
    deletedFileId,
    entitlementId,
    expenseProofId,
    feedbackId,
    feedbackRequestId,
    fileId,
    holdId,
    inviteId,
    layoutId,
    mismatchCheckId,
    mismatchId,
    newLinkId,
    oldDocId,
    operationId,
    organizedId,
    paymentLinkId,
    profileId,
    proposalAttachmentId,
    publicTripId,
    queryAttachmentId,
    responseId,
    storageId: await stored("loose"),
    teamPhotoId,
    travelBatchId,
    travellerPhotoId,
  };
}
