import {
  type AuthEmailControlKey,
  type AuthEmailDeliveryOutcome,
  type AuthEmailPurpose,
  executeAuthEmailDeliveryOrchestration,
} from "../../lib/authEmailDelivery";
import { prepareAuthEmailMessage } from "../../lib/authEmailHtml";
import {
  executeScheduledJobBoundary,
  scheduledJobControlKey,
} from "../../operationalScheduledJobs";
import { assertEdition001EventPayload } from "../../sacredBharatEditionEvents";
import { planDocumentPreviewPreparation } from "../documentPreviewLifecycle";
import { isDocumentPreviewRolloutAllowed } from "../documentPreviewRollout";
import {
  executeInboundIntentOrchestration,
  type InboundIntentInput,
} from "./inboundIntentPreparation";
import {
  executeAiProviderOrchestration,
  executeCashfreeNewOrderOrchestration,
} from "./majorCapabilityPreparation";
import {
  prepareWorkflowNotificationBoundary,
  type WorkflowNotificationPlan,
  workflowRoleEmailRecipientAddresses,
} from "./notifications";
import { catalogEntry } from "./operationalControls";
import type { ProductionTestRecipe } from "./productionTestRecipes";

export type RecordProductionTestEffect = (description: string) => Promise<void>;

async function recordAll(record: RecordProductionTestEffect, descriptions: readonly string[]) {
  await Promise.all(descriptions.map(record));
}

export async function executeProductionTestRecipe(
  recipe: ProductionTestRecipe,
  record: RecordProductionTestEffect
) {
  switch (recipe.kind) {
    case "inbound_leads": {
      const input: InboundIntentInput = {
        clientName: "Production Test Contact",
        consent: true,
        contactEmail: "recording-boundary@example.invalid",
        destination: "Kolkata",
        paxCount: 2,
        source: "Website",
        submissionKeyHash: "a".repeat(64),
      };
      await executeInboundIntentOrchestration(input, Date.now(), {
        persistIntent: async (prepared) => {
          if (!prepared.listSearchText.includes(prepared.clientName)) {
            throw new Error("INBOUND_PREPARATION_MISSING_SEARCH_TEXT");
          }
          await record("No lead was saved. It was a made-up website enquiry.");
          return "recorded-inbound-intent";
        },
        publishNotification: async (plan) => {
          await recordAll(record, [
            `Bell notice not sent. It would go to: ${plan.recipientRoles.join(", ")}.`,
            `Sales email not sent. It would go to: ${plan.recipientRoles.join(", ")}. Title: ${plan.title}.`,
            `Mailbox copy not sent. Number of addresses: ${plan.additionalEmailRecipients.length}.`,
          ]);
          return { recorded: true };
        },
        recordCreatedIntent: async () => {
          await record("Not noted as a real enquiry. Only this check keeps a note of it.");
        },
      });
      return;
    }
    case "auth_email": {
      const verification = await prepareAuthEmailMessage({
        ctaHref: "https://example.invalid/auth/verify",
        greetingName: "Account owner",
        purpose: "verification",
      });
      const reset = await prepareAuthEmailMessage({
        ctaHref: "https://example.invalid/auth/reset",
        greetingName: "Account owner",
        purpose: "password_reset",
      });
      if (!(verification.html.includes("Verify email") && reset.html.includes("Reset password"))) {
        throw new Error("AUTH_TEMPLATE_PREPARATION_FAILED");
      }
      const executeDelivery = async (
        controlKey: AuthEmailControlKey,
        purpose: AuthEmailPurpose,
        label: string,
        message: typeof verification
      ) => {
        let outcome: AuthEmailDeliveryOutcome | null = null;
        await executeAuthEmailDeliveryOrchestration(
          {
            controlKey,
            correlationSecret: `${controlKey}:recording-correlation`,
            deliveryConfig: { maxAttempts: 1, minIntervalMs: 0 },
            expiresAt: Date.now() + 60_000,
            html: message.html,
            purpose,
            recipient: "recording-boundary@example.invalid",
            subject: message.subject,
            text: message.text,
          },
          {
            getOutcome: () => Promise.resolve(outcome),
            now: Date.now,
            providerConfigured: true,
            recordStatus: async (statusInput, event) => {
              outcome = {
                attempts: event.attempts,
                correlationDigest: statusInput.correlationDigest,
                expiresAt: statusInput.expiresAt,
                purpose: statusInput.purpose,
                status: event.status,
                updatedAt: Date.now(),
              };
              await record(
                `${label} email: the result \u201c${event.status}\u201d was noted for this check only.`
              );
              return outcome;
            },
            resolveControl: async (resolvedKey) => {
              await record(`${label} email: found its switch, ${catalogEntry(resolvedKey).label}.`);
              return true;
            },
            sendEmail: async () => {
              await record(`${label} email not sent.`);
              return { error: null };
            },
          }
        );
      };
      await executeDelivery(
        "email.auth.verification",
        "verification",
        "Verification",
        verification
      );
      await executeDelivery("email.auth.password_reset", "password_reset", "Password reset", reset);
      await executeDelivery("email.auth.staff_setup", "password_reset", "Staff setup", reset);
      return;
    }
    case "crm_notifications": {
      const recipientRoles = ["Sales"];
      const plan: WorkflowNotificationPlan = {
        bellTargets: { kind: "roles", roles: recipientRoles },
        content: {
          body: "A production test reached the workflow notification boundary.",
          entityType: "productionTest",
          title: "Production Test notification",
        },
        emailTargets: { kind: "roles", roles: recipientRoles },
      };
      prepareWorkflowNotificationBoundary(plan);
      const emailRecipients = workflowRoleEmailRecipientAddresses(
        [
          {
            active: true,
            email: "sales-recording@example.invalid",
            roles: ["Sales"],
          },
          {
            active: true,
            email: "sales-head-recording@example.invalid",
            roles: ["Sales Head"],
          },
          {
            active: false,
            email: "inactive-recording@example.invalid",
            roles: ["Sales"],
          },
        ],
        recipientRoles
      );
      await recordAll(record, [
        `Bell notice not sent. It would go to: ${recipientRoles.join(", ")}.`,
        `CRM email not sent. Number of addresses: ${emailRecipients.length}.`,
      ]);
      return;
    }
    case "concierge":
    case "journey_planner": {
      const capability = recipe.kind === "concierge" ? "concierge" : "journeyPlanner";
      await executeAiProviderOrchestration(
        {
          capability,
          maxOutputTokens: 512,
          messages: [{ content: "Redacted production-test prompt", role: "user" }],
          models: ["recording-provider/model"],
          system: `Validated ${capability} production prompt`,
          totalTimeoutMs: 10_000,
        },
        async () => {
          await record(
            `The AI was not asked. The question for the ${recipe.kind === "concierge" ? "Concierge" : "Journey Planner"} was ready.`
          );
          return { recorded: true };
        }
      );
      return;
    }
    case "cashfree_new_order": {
      await executeCashfreeNewOrderOrchestration<{ id: string }, { id: string }>(
        {
          checkout: {
            totalAmount: 125_000,
            trip: { id: "trip-redacted", name: "Recorded itinerary" },
            user: {
              email: "recording-boundary@example.invalid",
              id: "account-redacted",
              name: "Account owner",
              phoneNumber: "phone-redacted",
            },
          },
          currency: "INR",
          orderId: "cit_bk_recording1234",
          travelers: 1,
        },
        {
          createPendingBooking: async () => {
            await record("No booking was saved. Payments already started are not affected.");
            return { id: "recorded-booking" };
          },
          createProviderOrder: async (prepared) => {
            await record(`No order was made at Cashfree. It was ready, in ${prepared.currency}.`);
            return { id: "recorded-provider-order" };
          },
        }
      );
      return;
    }
    case "document_preview": {
      const preparation = planDocumentPreviewPreparation({
        existing: null,
        fileName: "production-test.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        retryUnavailable: false,
        sourceStorageIdentity: "recorded-source",
      });
      if (
        preparation.operation !== "create" ||
        !isDocumentPreviewRolloutAllowed("commercialFile", preparation.previewKind, "all")
      ) {
        throw new Error("DOCUMENT_PREVIEW_PREPARATION_FAILED");
      }
      await recordAll(record, [
        `The file was not converted. Kind of file: ${preparation.previewKind}.`,
        "No preview was saved.",
      ]);
      return;
    }
    case "sacred_bharat_publication": {
      assertEdition001EventPayload({ event: "edition_restarted" });
      await recordAll(record, [
        "No visit to Sacred Bharat / 001 was saved.",
        "No player activity was saved, and no total was changed.",
      ]);
      return;
    }
    case "scheduled_job": {
      if (!recipe.scheduledJob) {
        throw new Error("SCHEDULED_JOB_SELECTION_REQUIRED");
      }
      const controlKey = scheduledJobControlKey(recipe.scheduledJob);
      await executeScheduledJobBoundary(recipe.scheduledJob, async (target) => {
        await record(
          `${catalogEntry(controlKey).label} was not run. For a developer: ${target.mutationName}.`
        );
      });
      return;
    }
    default:
      throw new Error("UNKNOWN_PRODUCTION_TEST_RECIPE");
  }
}
