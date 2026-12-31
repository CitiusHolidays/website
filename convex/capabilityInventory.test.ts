import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverConvexRegistrations,
  registrationsInSource,
} from "../config/release/convex-registration-inventory";

type CapabilityClass = "admin-only" | "internal" | "migration" | "public-product" | "server-only";

interface Capability {
  classification: CapabilityClass;
  kind: string;
  module: string;
  name: string;
}

const CONVEX_ROOT = dirname(fileURLToPath(import.meta.url));
const EXPECTED_CAPABILITY_HASH = "4b85766f62011b50b13748e70c4cfcc0165e243b14ce709877ded11ac649796a";
const ALLOWED_REGISTRATION_FACTORIES = new Set(["crm/commercialFiles.ts:mutationWithAccess"]);

const ADMIN_ONLY_CAPABILITIES = new Set(["crm/postTourReports.archive"]);

const ADMIN_ONLY_MODULES = new Set([
  "crm/googleDriveConnection",
  "crm/googleDriveConnectionActions",
  "crm/leaveApprovers",
  "crm/leavePolicy",
  "crm/officeCheckInAdmin",
  "crm/productionTestLab",
  "crm/settings",
  "crm/staffImport",
  "crm/staffWorkbookUpdates",
  "sacredBharatEditionEvents",
]);

const AI_SERVER_ONLY_CAPABILITIES = new Set([
  "aiRuntime.consumeRateLimit",
  "aiRuntime.recordTelemetry",
]);

const PAYMENT_SERVER_ONLY_CAPABILITIES = new Set([
  "bookings.confirmBookingByOrderId",
  "bookings.createPendingBooking",
  "bookings.markPaymentFailedByOrderId",
  "bookings.markRefundedByPaymentId",
]);

const PAYMENT_LINK_SERVER_ONLY_CAPABILITIES = new Set([
  "crm/paymentLinkEvents.recordCashfreeLinkEvent",
]);

const E2E_SERVER_ONLY_CAPABILITIES = new Set([
  "crm/e2eAssertions.travellerExists",
  "crm/e2eSeedActions.cleanup",
  "crm/e2eSeedActions.run",
]);

const SERVER_ONLY_CAPABILITIES = new Set([
  ...AI_SERVER_ONLY_CAPABILITIES,
  ...E2E_SERVER_ONLY_CAPABILITIES,
  ...PAYMENT_LINK_SERVER_ONLY_CAPABILITIES,
  ...PAYMENT_SERVER_ONLY_CAPABILITIES,
  "crm/officeCheckIns.clockInViaGateway",
  "crm/officeCheckIns.clockOutViaGateway",
  "crm/settings.resolveOperationalControlsForGateway",
  "sacredBharatEditionEvents.recordEdition001EventGateway",
  "eventPhotoBooth.recordMetricGateway",
]);

function classify(module: string, name: string, kind: string): CapabilityClass {
  if (kind.startsWith("internal")) {
    return "internal";
  }
  const identity = `${module}.${name}`;
  if (module === "migrations" || identity === "authSync.repairAuthLinks") {
    return "migration";
  }
  if (SERVER_ONLY_CAPABILITIES.has(identity)) {
    return "server-only";
  }
  if (ADMIN_ONLY_MODULES.has(module) || ADMIN_ONLY_CAPABILITIES.has(identity)) {
    return "admin-only";
  }
  return "public-product";
}

function discoverCapabilities(): Capability[] {
  return discoverConvexRegistrations(CONVEX_ROOT, ALLOWED_REGISTRATION_FACTORIES)
    .map(({ kind, module, name }) => ({
      classification: classify(module, name, kind),
      kind,
      module,
      name,
    }))
    .sort((left, right) =>
      `${left.module}.${left.name}`.localeCompare(`${right.module}.${right.name}`)
    );
}

function capabilityHash(capabilities: Capability[]) {
  const snapshot = capabilities
    .map(({ classification, kind, module, name }) => `${module}.${name}:${kind}:${classification}`)
    .join("\n");
  return createHash("sha256").update(snapshot).digest("hex");
}

describe("Convex capability inventory", () => {
  test("Fails closed when an exported capability uses an unrecognized registration factory", () => {
    const source = `
      import { mutation } from "./_generated/server";
      function hiddenRegistration(config: object) { return mutation(config as never); }
      export const hiddenCapability = hiddenRegistration({ args: {}, returns: {}, handler() {} });
    `;
    expect(() => registrationsInSource(source, "fixture.ts")).toThrow(
      "Unrecognized Convex registration factory fixture.ts:hiddenRegistration"
    );
  });

  test("Classifies the one-call portal sign-in bootstrap like the identity sync it extends", () => {
    const sync = discoverCapabilities().filter(({ module }) => module === "authSync");
    const classOf = (name: string) => sync.find((entry) => entry.name === name)?.classification;
    expect(classOf("syncMyPortalAccess")).toBe(classOf("syncMyAuthIdentity"));
    expect(classOf("syncMyPortalAccess")).toBe("public-product");
  });

  test("Every registered backend function is classified by the reviewed snapshot", () => {
    const capabilities = discoverCapabilities();
    expect(capabilities.length).toBeGreaterThan(200);
    expect(capabilityHash(capabilities)).toBe(EXPECTED_CAPABILITY_HASH);
  });

  test("classifies Citius Connect field sync as product APIs with the passport grant internal", () => {
    const field = discoverCapabilities().filter(({ module }) =>
      ["crm/fieldSync", "crm/fieldPassports", "crm/fieldPassportActions"].includes(module)
    );
    expect(
      field.map(
        ({ classification, kind, module, name }) => `${module}.${name}:${kind}:${classification}`
      )
    ).toEqual([
      "crm/fieldPassportActions.getFieldPassportFile:action:public-product",
      "crm/fieldPassports.authorizeFieldPassportRead:internalMutation:internal",
      "crm/fieldPassports.canListFieldPassportAccess:query:public-product",
      "crm/fieldPassports.listFieldPassportAccess:query:public-product",
      "crm/fieldPassports.listFieldPassports:query:public-product",
      "crm/fieldPassports.withdrawFieldPassportPreview:internalMutation:internal",
      "crm/fieldSync.listAnnouncements:query:public-product",
      "crm/fieldSync.listLatestHeadcounts:query:public-product",
      "crm/fieldSync.pushHeadcountStop:mutation:public-product",
      "crm/fieldSync.recordAnnouncement:mutation:public-product",
    ]);
  });

  test("keeps the Google Drive connection Admin-only and Passport Name Scan workers internal", () => {
    const modules = new Set([
      "crm/googleDriveConnection",
      "crm/googleDriveConnectionActions",
      "crm/googleDriveMaintenance",
      "crm/googleDriveMaintenanceActions",
      "crm/passportNameScanActions",
      "crm/passportCheck",
      "crm/passportCheckActions",
      "crm/passportNameScanRetention",
      "crm/passportNameScans",
    ]);
    const publicEntries = discoverCapabilities()
      .filter(({ kind, module }) => modules.has(module) && !kind.startsWith("internal"))
      .map(
        ({ classification, kind, module, name }) => `${module}.${name}:${kind}:${classification}`
      );
    expect(publicEntries).toEqual([
      "crm/googleDriveConnection.clearLeftoverTempDocs:mutation:admin-only",
      "crm/googleDriveConnection.getConnectionStatus:query:admin-only",
      "crm/googleDriveConnectionActions.disconnect:action:admin-only",
      "crm/googleDriveConnectionActions.retryRevocations:action:admin-only",
      "crm/googleDriveConnectionActions.startConnection:action:admin-only",
      // The staff check of passport details checks office access and authority itself (ADR 0022).
      "crm/passportCheck.openPassportCheck:mutation:public-product",
      "crm/passportCheckActions.decidePassportCheck:action:public-product",
      // Each Passport Name Scan entry point checks Manage Visa plus a Job Card grant itself.
      "crm/passportNameScans.applyNames:mutation:public-product",
      "crm/passportNameScans.dismissResult:mutation:public-product",
      "crm/passportNameScans.getLatestScan:query:public-product",
      "crm/passportNameScans.getScanAvailability:query:public-product",
      "crm/passportNameScans.restartScan:mutation:public-product",
      "crm/passportNameScans.startScan:mutation:public-product",
    ]);
  });

  test("Classifies trip reminders: the customer's four commands, and private work behind them", () => {
    expect(
      discoverCapabilities()
        .filter(({ module }) => module === "customerTripReminders")
        .map(({ classification, kind, name }) => `${name}:${kind}:${classification}`)
    ).toEqual([
      "announcePlan:internalMutation:internal",
      "choose:mutation:public-product",
      "confirmCode:mutation:public-product",
      "dropCode:internalMutation:internal",
      "getMine:query:public-product",
      "requestCode:mutation:public-product",
    ]);
  });

  test("classifies the Tour Manager legacy-names backfill as internal capabilities", () => {
    expect(
      discoverCapabilities()
        .filter(({ module }) => module === "crm/tourManagerLegacyNamesMigration")
        .map(({ classification, kind, name }) => `${name}:${kind}:${classification}`)
    ).toEqual([
      "getTourManagerLegacyNamesMigrationStatus:internalQuery:internal",
      "migrateTourManagerLegacyNames:internalMutation:internal",
      "verifyTourManagerLegacyNames:internalMutation:internal",
    ]);
  });

  test("Classifies the assigned Tour Manager backfill as secret-guarded internal capabilities", () => {
    const capabilities = discoverCapabilities().filter(
      ({ module }) => module === "crm/tourManagerVisibilityMigration"
    );
    expect(capabilities).toEqual([
      {
        classification: "internal",
        kind: "internalQuery",
        module: "crm/tourManagerVisibilityMigration",
        name: "getAssignedTourManagerStaffIdsMigrationStatus",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/tourManagerVisibilityMigration",
        name: "migrateAssignedTourManagerStaffIds",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/tourManagerVisibilityMigration",
        name: "verifyAssignedTourManagerStaffIds",
      },
    ]);
  });

  test("classifies scoped navigation reads and acknowledgements as product capabilities, with retention private", () => {
    const capabilities = discoverCapabilities().filter(
      ({ module }) => module === "crm/navShortcuts"
    );
    expect(capabilities).toContainEqual({
      classification: "public-product",
      kind: "query",
      module: "crm/navShortcuts",
      name: "workState",
    });
    expect(capabilities).toContainEqual({
      classification: "public-product",
      kind: "mutation",
      module: "crm/navShortcuts",
      name: "acknowledgeActivity",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalMutation",
      module: "crm/navShortcuts",
      name: "cleanupSeenForNotification",
    });
  });

  test("Classifies the staff travel schedule and external tour-manager directory as staff product capabilities", () => {
    const capabilities = discoverCapabilities();
    const travel = capabilities.filter(
      ({ module }) => module === "crm/staffTravel" || module === "crm/externalTourManagerProfiles"
    );
    expect(travel).toHaveLength(16);
    expect(travel.every(({ classification }) => classification === "public-product")).toBe(true);
    for (const [module, names] of [
      ["crm/staffTravel", ["create", "update", "cancel"]],
      ["crm/externalTourManagerProfiles", ["create", "update", "setAppAccess"]],
    ] as const) {
      for (const name of names) {
        expect(travel).toContainEqual({
          classification: "public-product",
          kind: "mutation",
          module,
          name,
        });
      }
    }
  });

  test("classifies structured report reading/preparation as staff product APIs and archive as Admin-only", () => {
    const reports = discoverCapabilities().filter(({ module }) => module === "crm/postTourReports");
    expect(reports).toEqual([
      {
        classification: "admin-only",
        kind: "mutation",
        module: "crm/postTourReports",
        name: "archive",
      },
      {
        classification: "public-product",
        kind: "mutation",
        module: "crm/postTourReports",
        name: "saveDraft",
      },
      {
        classification: "public-product",
        kind: "mutation",
        module: "crm/postTourReports",
        name: "submit",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/postTourReports",
        name: "workspace",
      },
    ]);
  });

  test("Classifies staff feedback endpoints as product capabilities and storage helpers as internal", () => {
    const capabilities = discoverCapabilities();
    const feedback = capabilities.filter(
      ({ module }) => module === "crm/postTourFeedback" || module === "crm/postTourFeedbackActions"
    );
    expect(feedback).toHaveLength(14);
    for (const [name, kind] of [
      ["list", "query"],
      ["listJobs", "query"],
      ["getJobContext", "query"],
      ["create", "mutation"],
      ["update", "mutation"],
      ["remove", "mutation"],
      ["removePhoto", "mutation"],
    ]) {
      expect(feedback).toContainEqual({
        classification: "public-product",
        kind,
        module: "crm/postTourFeedback",
        name,
      });
    }
    for (const name of ["getPhotoFile", "getPhotoThumbnail", "getPhotoDisplay"]) {
      expect(feedback).toContainEqual({
        classification: "public-product",
        kind: "action",
        module: "crm/postTourFeedbackActions",
        name,
      });
    }
    for (const [name, kind] of [
      ["verifyPhotoUpload", "internalQuery"],
      ["savePhoto", "internalMutation"],
      ["photoRecord", "internalQuery"],
    ]) {
      expect(feedback).toContainEqual({
        classification: "internal",
        kind,
        module: "crm/postTourFeedback",
        name,
      });
    }
    expect(feedback).toContainEqual({
      classification: "internal",
      kind: "internalAction",
      module: "crm/postTourFeedbackActions",
      name: "validateAndSavePhoto",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalMutation",
      module: "crm/rateLimitMaintenance",
      name: "consumePostTourMediaRead",
    });
  });

  test("Classifies scoped traveller feedback functions separately from private storage helpers", () => {
    const capabilities = discoverCapabilities();
    const feedback = capabilities.filter(({ module }) => module.startsWith("crm/travelerFeedback"));
    expect(feedback).toHaveLength(18);
    for (const name of ["listRequests", "getRequestAccess", "getAppFeedback", "listResponses"]) {
      expect(feedback).toContainEqual({
        classification: "public-product",
        kind: "query",
        module: "crm/travelerFeedback",
        name,
      });
    }
    for (const name of ["createRequest", "getPhotoFile", "getPhotoThumbnail", "getPhotoDisplay"]) {
      expect(feedback).toContainEqual({
        classification: "public-product",
        kind: "action",
        module: "crm/travelerFeedbackActions",
        name,
      });
    }
    for (const name of [
      "issueRequest",
      "openForm",
      "submitResponse",
      "authorizePhoto",
      "savePhoto",
    ]) {
      expect(feedback).toContainEqual({
        classification: "internal",
        kind: "internalMutation",
        module: "crm/travelerFeedback",
        name,
      });
    }
    expect(feedback).toContainEqual({
      classification: "internal",
      kind: "internalQuery",
      module: "crm/travelerFeedback",
      name: "photoRecord",
    });
    for (const name of ["revokeRequest", "setAppFeedbackOpen"]) {
      expect(feedback).toContainEqual({
        classification: "public-product",
        kind: "mutation",
        module: "crm/travelerFeedback",
        name,
      });
    }
    expect(feedback).toContainEqual({
      classification: "internal",
      kind: "internalAction",
      module: "crm/travelerFeedbackActions",
      name: "normalizeAndSavePhoto",
    });
  });

  test("Classifies document preview access as public product and preparation as internal", () => {
    const capabilities = discoverCapabilities();
    for (const capability of [
      {
        classification: "public-product",
        kind: "query",
        module: "crm/documentPreview",
        name: "getStatus",
      },
      {
        classification: "public-product",
        kind: "mutation",
        module: "crm/documentPreview",
        name: "retry",
      },
      {
        classification: "public-product",
        kind: "action",
        module: "crm/documentPreviewActions",
        name: "getPreviewFile",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/documentPreview",
        name: "claimNextPreparation",
      },
      {
        classification: "internal",
        kind: "internalAction",
        module: "crm/documentPreviewActions",
        name: "getClaimedSourceFile",
      },
      {
        classification: "internal",
        kind: "internalAction",
        module: "crm/documentPreviewActions",
        name: "completePreparation",
      },
    ] satisfies Capability[]) {
      expect(capabilities).toContainEqual(capability);
    }
  });

  test("Distinguishes public, server, internal, admin, and migration capabilities", () => {
    const capabilities = discoverCapabilities();
    const classes = new Set(capabilities.map((entry) => entry.classification));
    expect(classes).toEqual(
      new Set<CapabilityClass>([
        "admin-only",
        "internal",
        "migration",
        "public-product",
        "server-only",
      ])
    );
    for (const name of [
      "backfillSacredBharatLeaderboard",
      "verifySacredBharatLeaderboard",
      "getSacredBharatLeaderboardMigrationStatus",
      "backfillTravelBatchSummaries",
      "verifyTravelBatchSummaries",
      "getTravelBatchSummaryMigrationStatus",
      "migrateRoomTypes",
      "verifyRoomTypes",
      "getRoomTypeMigrationStatus",
    ]) {
      expect(capabilities).toContainEqual({
        classification: "internal",
        kind: name.startsWith("get") ? "internalQuery" : "internalMutation",
        module: "migrations",
        name,
      });
    }
    for (const capability of [
      {
        classification: "public-product",
        kind: "query",
        module: "crm/proposals",
        name: "listLinkedQueriesPage",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/queryCommercialProjection",
        name: "reconcileQueryCommercialProjection",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/finance",
        name: "listFinanceOutstanding",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/finance",
        name: "listFinancePnl",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/metricAggregates",
        name: "syncJobInvoicePage",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/listSearch",
        name: "reconcileDirtyPage",
      },
      {
        classification: "public-product",
        kind: "mutation",
        module: "crm/workflowNudges",
        name: "classifyStaleNudgeRun",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/workflowNudges",
        name: "getNudgeRun",
      },
      {
        classification: "public-product",
        kind: "mutation",
        module: "crm/workflowNudges",
        name: "retryNudgeRun",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/rateLimitMaintenance",
        name: "cleanupExpired",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/rateLimitMaintenance",
        name: "consumePortalFileDownload",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/closedLeadStageMigration",
        name: "migrateClosedLeadStages",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/closedLeadStageMigration",
        name: "verifyClosedLeadStages",
      },
      {
        classification: "internal",
        kind: "internalQuery",
        module: "crm/closedLeadStageMigration",
        name: "getClosedLeadStageMigrationStatus",
      },
      {
        classification: "public-product",
        kind: "mutation",
        module: "crm/queries",
        name: "applySalesDecision",
      },
      {
        classification: "public-product",
        kind: "mutation",
        module: "crm/queries",
        name: "updateContractingProgress",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/proposalAttachments",
        name: "getSummaryReadiness",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/proposalAttachments",
        name: "startSummaryReconciliation",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/proposalAttachments",
        name: "reconcileSummaryPage",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/notificationEmailLedger",
        name: "listDeliverySummary",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/notificationEmailLedger",
        name: "startDeliverySummaryReconciliation",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/notificationEmailLedger",
        name: "reconcileDeliverySummaryPage",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/activity",
        name: "notificationBellState",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/notificationUnreadProjectionMigration",
        name: "startReconciliation",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/notificationUnreadProjectionMigration",
        name: "reconcilePage",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "authEmailDeliveries",
        name: "recordOutcome",
      },
      {
        classification: "internal",
        kind: "internalQuery",
        module: "authEmailDeliveries",
        name: "getOutcome",
      },
      {
        classification: "internal",
        kind: "internalQuery",
        module: "authEmailDeliveries",
        name: "listRecentOutcomes",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "authEmailDeliveryIntents",
        name: "prepare",
      },
      {
        classification: "internal",
        kind: "internalQuery",
        module: "authEmailDeliveryIntents",
        name: "resolve",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/commercialFiles",
        name: "continuePurgeExpired",
      },
      {
        classification: "internal",
        kind: "internalQuery",
        module: "crm/commercialFiles",
        name: "getPurgeStatus",
      },
      {
        classification: "internal",
        kind: "internalAction",
        module: "crm/invoiceOutstandingProjection",
        name: "processProjectionPage",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/invoiceOutstandingProjection",
        name: "startProjectionReconciliation",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "crm/leaveLapse",
        name: "getClSlLapseStatus",
      },
      {
        classification: "internal",
        kind: "internalAction",
        module: "crm/leaveLapse",
        name: "processClSlLapsePage",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "sacredBharatGroupMembershipMigration",
        name: "backfillGroupMemberCounts",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "sacredBharatGroupMembershipMigration",
        name: "verifyGroupMemberCounts",
      },
      {
        classification: "internal",
        kind: "internalQuery",
        module: "sacredBharatGroupMembershipMigration",
        name: "getGroupMemberCountMigrationStatus",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "sacredBharatLeaderboardRankMigration",
        name: "backfillLeaderboardRanks",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "sacredBharatLeaderboardRankMigration",
        name: "verifyLeaderboardRanks",
      },
      {
        classification: "internal",
        kind: "internalQuery",
        module: "sacredBharatLeaderboardRankMigration",
        name: "getLeaderboardRankMigrationStatus",
      },
    ] satisfies Capability[]) {
      expect(capabilities).toContainEqual(capability);
    }
    expect(capabilities).not.toContainEqual({
      classification: "internal",
      kind: "internalAction",
      module: "email",
      name: "send",
    });
  });

  test("Retires the unused pending approval counter from the public export surface", () => {
    const capabilities = discoverCapabilities();
    const approvalsSource = readFileSync(join(CONVEX_ROOT, "crm/approvals.ts"), "utf8");
    const exportSurface = readFileSync(join(CONVEX_ROOT, "_exportSurface.ts"), "utf8");

    expect(capabilities).not.toContainEqual({
      classification: "public-product",
      kind: "query",
      module: "crm/approvals",
      name: "pendingCount",
    });
    expect(approvalsSource).not.toContain("pendingCount");
    expect(exportSurface).not.toContain("crm_approvals.pendingCount");
  });

  test("Retires the deprecated compatibility functions that no client calls", () => {
    const names = new Set(discoverCapabilities().map(({ module, name }) => `${module}.${name}`));
    for (const replacement of [
      "crm/proposals.sendToSales",
      "crm/queries.applySalesDecision",
      "crm/staffAction.startStaffOnboarding",
    ]) {
      expect(names.has(replacement), replacement).toBe(true);
    }
    for (const retired of [
      "crm/proposals.markAccepted",
      "crm/proposals.markSent",
      "crm/queries.updateStatus",
      "crm/staffAction.adminSendResetEmail",
    ]) {
      expect(names.has(retired), retired).toBe(false);
    }
  });

  test("Exposes bounded inbound dismissal without the unrelated-query conversion escape hatch", () => {
    const capabilities = discoverCapabilities();
    expect(capabilities).toContainEqual({
      classification: "public-product",
      kind: "mutation",
      module: "crm/inboundQueryIntents",
      name: "dismiss",
    });
    expect(capabilities).not.toContainEqual(
      expect.objectContaining({
        module: "crm/inboundQueryIntents",
        name: "markConverted",
      })
    );
  });

  test("Classifies the reviewed customer and repair capabilities explicitly", () => {
    const capabilities = discoverCapabilities();
    for (const capability of [
      {
        classification: "public-product",
        kind: "query",
        module: "bookings",
        name: "getMyJourneyDetail",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "bookings",
        name: "getMyJourneySummaries",
      },
      {
        classification: "public-product",
        kind: "query",
        module: "customerConfirmedTrips",
        name: "getMyConfirmedTripPackets",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/customerAttributionMigration",
        name: "backfillCustomerAttribution",
      },
      {
        classification: "internal",
        kind: "internalMutation",
        module: "crm/expenseLifecycleMigration",
        name: "repairExpenseLifecycle",
      },
    ] as const) {
      expect(capabilities).toContainEqual(capability);
    }
  });

  test("Classifies identity migration and explicit Account Holder capabilities", () => {
    const capabilities = discoverCapabilities();
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalMutation",
      module: "authIdentityMigration",
      name: "runAuthIdentityMigrationPage",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalQuery",
      module: "authIdentityMigration",
      name: "getAuthIdentityMigrationStatus",
    });
    expect(capabilities).toContainEqual({
      classification: "public-product",
      kind: "query",
      module: "customerConfirmedTrips",
      name: "listAccountHolderOptions",
    });
    expect(capabilities).toContainEqual({
      classification: "public-product",
      kind: "mutation",
      module: "customerConfirmedTrips",
      name: "grantConfirmedTripEntitlement",
    });
    expect(capabilities).toContainEqual({
      classification: "public-product",
      kind: "mutation",
      module: "userProfiles",
      name: "establishMyIdentity",
    });
  });

  test("Includes wrapped Commercial Files mutations as public-product capabilities", () => {
    const capabilities = discoverCapabilities();
    for (const name of [
      "updateNote",
      "deleteFile",
      "deleteCurrentProposalDoc",
      "restoreFile",
      "restoreProposalHistory",
    ]) {
      expect(capabilities).toContainEqual({
        classification: "public-product",
        kind: "mutation",
        module: "crm/commercialFiles",
        name,
      });
    }
  });

  test("Server-only payment writers retain the secret guard", () => {
    const source = readFileSync(join(CONVEX_ROOT, "bookings.ts"), "utf8");
    for (const name of PAYMENT_SERVER_ONLY_CAPABILITIES) {
      expect(source).toContain(`export const ${name.split(".")[1]} = mutation`);
    }
    expect(source.match(/assertPaymentMutationSecret\(args\.serverSecret\)/g)).toHaveLength(4);
  });

  test("Server-only payment-link functions retain the secret guard", () => {
    for (const identity of PAYMENT_LINK_SERVER_ONLY_CAPABILITIES) {
      const [module, name] = identity.split(".");
      const source = readFileSync(join(CONVEX_ROOT, `${module}.ts`), "utf8");
      const [, body = ""] = source.split(`export const ${name} = `);
      expect(body.split("handler: async (ctx, args) => {\n")[1]?.trimStart(), identity).toStartWith(
        "assertPaymentMutationSecret(args.serverSecret);"
      );
    }
  });

  test("Server-only AI runtime writers retain their secret guard", () => {
    const source = readFileSync(join(CONVEX_ROOT, "aiRuntime.ts"), "utf8");
    expect(source.match(/assertRuntimeSecret\(args\.secret\)/g)).toHaveLength(2);
  });

  test("Server-only E2E endpoints retain their secret guard", () => {
    const assertions = readFileSync(join(CONVEX_ROOT, "crm/e2eAssertions.ts"), "utf8");
    const fixtures = readFileSync(join(CONVEX_ROOT, "crm/e2eFixtures.ts"), "utf8");
    const ownership = readFileSync(join(CONVEX_ROOT, "crm/e2eRunOwnership.ts"), "utf8");
    const seed = readFileSync(join(CONVEX_ROOT, "crm/e2eSeedActions.ts"), "utf8");
    expect(assertions).toContain("export const travellerExists = internalQuery");
    expect(fixtures).toContain("export const createCustomerAccountJourney = internalMutation");
    expect(fixtures).toContain("assertE2eSecret()");
    expect(ownership).toContain("export const auditTarget = internalQuery");
    expect(ownership).toContain("assertE2eSecret()");
    expect(ownership).toContain("assertE2eTargetIdentity(args.targetId)");
    expect(seed).toContain("export const run = internalAction");
    expect(seed).toContain("assertE2eSecret()");
    expect(assertions).not.toContain("secret: v.string()");
    expect(seed).not.toContain("secret: v.string()");
  });

  test("classifies the runtime gateway, exact-Admin changes, and release-only setup separately", () => {
    const capabilities = discoverCapabilities();
    expect(capabilities).toContainEqual({
      classification: "server-only",
      kind: "mutation",
      module: "crm/settings",
      name: "resolveOperationalControlsForGateway",
    });
    expect(capabilities).toContainEqual({
      classification: "admin-only",
      kind: "mutation",
      module: "crm/settings",
      name: "applyOperationalChangeSet",
    });
    expect(capabilities).toContainEqual({
      classification: "admin-only",
      kind: "query",
      module: "crm/settings",
      name: "listOperationalControls",
    });
    expect(capabilities).toContainEqual({
      classification: "admin-only",
      kind: "action",
      module: "crm/productionTestLab",
      name: "runRecipes",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalMutation",
      module: "crm/settings",
      name: "beginOperationalEffectInternal",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalMutation",
      module: "crm/settings",
      name: "activateOperationalControlPlane",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalAction",
      module: "operationalScheduledJobs",
      name: "run",
    });
  });

  test("Classifies photo booth management, server metrics and private storage helpers", () => {
    const capabilities = discoverCapabilities();
    const booth = capabilities.filter(({ module }) => module.startsWith("eventPhotoBooth"));
    expect(booth).toHaveLength(13);
    for (const [name, kind] of [
      ["getMyAccess", "query"],
      ["getParticipantState", "query"],
      ["getManagementState", "query"],
      ["listAssignableStaff", "query"],
      ["setAvailability", "mutation"],
      ["saveDraftScenes", "mutation"],
      ["publishScenes", "mutation"],
      ["setStaffAssignment", "mutation"],
    ]) {
      expect(booth).toContainEqual({
        classification: "public-product",
        kind,
        module: "eventPhotoBooth",
        name,
      });
    }
    expect(booth).toContainEqual({
      classification: "public-product",
      kind: "action",
      module: "eventPhotoBoothArtwork",
      name: "uploadArtwork",
    });
    expect(booth).toContainEqual({
      classification: "server-only",
      kind: "mutation",
      module: "eventPhotoBooth",
      name: "recordMetricGateway",
    });
    for (const name of ["cleanupRateKey", "registerArtwork", "cleanupArtwork"]) {
      expect(booth).toContainEqual({
        classification: "internal",
        kind: "internalMutation",
        module: "eventPhotoBooth",
        name,
      });
    }
  });

  test("Classifies office check-in gateways as server-only and rule administration as admin-only", () => {
    const capabilities = discoverCapabilities();
    const checkIns = capabilities.filter(({ module }) => module.startsWith("crm/officeCheckIn"));
    expect(checkIns).toHaveLength(16);
    for (const name of ["clockInViaGateway", "clockOutViaGateway"]) {
      expect(checkIns).toContainEqual({
        classification: "server-only",
        kind: "mutation",
        module: "crm/officeCheckIns",
        name,
      });
    }
    for (const [name, kind] of [
      ["myStatus", "query"],
      ["teamDay", "query"],
      ["history", "query"],
      ["review", "mutation"],
      // Own session only, checked in the handler.
      ["chooseAwayReason", "mutation"],
      ["correctTimes", "mutation"],
      ["recordManualEntry", "mutation"],
      // Role-gated in the handler: Admin erases, Directors delete with a trail.
      ["deleteCheckIn", "mutation"],
    ]) {
      expect(checkIns).toContainEqual({
        classification: "public-product",
        kind,
        module: "crm/officeCheckIns",
        name,
      });
    }
    for (const [name, kind] of [
      ["overview", "query"],
      ["createOffice", "mutation"],
      ["saveRule", "mutation"],
      ["assignStaffOffice", "mutation"],
    ]) {
      expect(checkIns).toContainEqual({
        classification: "admin-only",
        kind,
        module: "crm/officeCheckInAdmin",
        name,
      });
    }
    for (const name of ["purgeExpired", "continuePurge"]) {
      expect(checkIns).toContainEqual({
        classification: "internal",
        kind: "internalMutation",
        module: "crm/officeCheckInRetention",
        name,
      });
    }
  });

  test("classifies Sacred Bharat Edition events as a server gateway plus exact-Admin metrics", () => {
    const capabilities = discoverCapabilities();
    expect(capabilities).toContainEqual({
      classification: "server-only",
      kind: "mutation",
      module: "sacredBharatEditionEvents",
      name: "recordEdition001EventGateway",
    });
    expect(capabilities).toContainEqual({
      classification: "admin-only",
      kind: "query",
      module: "sacredBharatEditionEvents",
      name: "getEdition001AttributionMetrics",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalMutation",
      module: "sacredBharatEditionEvents",
      name: "cleanupExpiredRateLimitKeys",
    });
    expect(capabilities).toContainEqual({
      classification: "internal",
      kind: "internalMutation",
      module: "sacredBharatEditionEvents",
      name: "purgeEdition001Event",
    });
  });
});

test("notification recovery workers are internal capabilities", () => {
  const entries = discoverCapabilities().filter(
    (entry) =>
      entry.module === "crm/notificationEmailOutbox" ||
      (entry.module === "crm/notificationEmails" && entry.name === "dispatchNotificationEmail")
  );
  expect(entries).toHaveLength(6);
  expect(entries.every((entry) => entry.classification === "internal")).toBe(true);
});
