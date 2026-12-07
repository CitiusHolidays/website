import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fromPartial } from "@total-typescript/shoehorn";
import {
  SENTRY_ERROR_SAMPLE_RATE,
  SENTRY_MAX_EVENT_BYTES,
  SENTRY_PER_SOURCE_EVENTS_PER_MINUTE,
  SENTRY_REDACTION_POLICY_VERSION,
} from "../../src/lib/observability/sentry/policy.mjs";
import { parseErrorMonitoringReadiness } from "./error-monitoring-readiness";
import readinessJson from "./error-monitoring-readiness.json";

const ROOT = join(import.meta.dir, "../..");
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

const completeDecision = {
  ...readinessJson,
  ownership: {
    costOwner: "Operations",
    incidentOwner: "On-call",
    operationsOwner: "Operations",
    privacyOwner: "Privacy",
  },
  policy: {
    maxEventBytes: 8192,
    perSourceEventsPerMinute: 10,
    redactionPolicyVersion: "errors-v1",
    retentionDays: 14,
    sampleRate: 0.25,
    sourceMaps: "private-provider-only",
  },
  provider: "reviewed-provider-and-version",
};

describe("Error-monitoring readiness", () => {
  test("Keeps the checked-in state honest: provider and policy chosen, owners still unnamed", () => {
    const readiness = parseErrorMonitoringReadiness(readinessJson);
    expect(readiness).toMatchObject({
      previewEvidence: null,
      provider: "sentry (@sentry/nextjs 11.23.0)",
      status: "ownership_required",
    });
    expect(Object.values(readiness.ownership)).toEqual([null, null, null, null]);
  });

  test("Names the exact Sentry version installed and the policy the code enforces", () => {
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const packageJson = fromPartial<{ dependencies?: Record<string, string> }>(
      JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"))
    );
    const version = packageJson.dependencies?.["@sentry/nextjs"];
    expect(version).toMatch(EXACT_VERSION);
    expect(readinessJson.provider).toBe(`sentry (@sentry/nextjs ${version})`);
    expect(readinessJson.policy).toMatchObject({
      maxEventBytes: SENTRY_MAX_EVENT_BYTES,
      perSourceEventsPerMinute: SENTRY_PER_SOURCE_EVENTS_PER_MINUTE,
      redactionPolicyVersion: SENTRY_REDACTION_POLICY_VERSION,
      sampleRate: SENTRY_ERROR_SAMPLE_RATE,
      sourceMaps: "private-provider-only",
    });
  });

  test("ownership_required needs a chosen provider and policy, and must advance once owners exist", () => {
    expect(() =>
      parseErrorMonitoringReadiness({
        ...readinessJson,
        policy: { ...readinessJson.policy, sourceMaps: "undecided" },
      })
    ).toThrow("chosen provider and a complete policy");
    expect(() => parseErrorMonitoringReadiness({ ...readinessJson, provider: null })).toThrow(
      "chosen provider and a complete policy"
    );
    expect(() =>
      parseErrorMonitoringReadiness({ ...completeDecision, status: "ownership_required" })
    ).toThrow("must advance once every owner is named");
    expect(
      parseErrorMonitoringReadiness({
        ...readinessJson,
        ownership: { ...readinessJson.ownership, privacyOwner: "Privacy" },
      }).status
    ).toBe("ownership_required");
  });

  test("Requires complete ownership and policy before configuration can be called ready", () => {
    expect(() =>
      parseErrorMonitoringReadiness({
        ...readinessJson,
        provider: "provider",
        status: "preview_configuration_ready",
      })
    ).toThrow("complete provider, ownership, and policy");
    expect(() =>
      parseErrorMonitoringReadiness({ ...readinessJson, status: "preview_verified" })
    ).toThrow("complete provider, ownership, and policy");
    expect(
      parseErrorMonitoringReadiness({
        ...completeDecision,
        status: "preview_configuration_ready",
      }).status
    ).toBe("preview_configuration_ready");
  });

  test("Accepts Preview verification only with every synthetic source and no Production identity", () => {
    const previewEvidence = {
      syntheticChecks: [
        "next-server",
        "react-boundary",
        "unhandled-rejection",
        "window-error",
        "provider-alert",
      ],
      target: {
        convexSiteOrigin: "https://elegant-bullfrog-454.convex.site",
        convexSourceHash: "a".repeat(64),
        frontendOrigin: "https://website-preview.example.com",
        id: "preview-elegant-bullfrog-454-monitoring",
        revision: "b".repeat(40),
        target: "preview",
      },
    };
    expect(
      parseErrorMonitoringReadiness({
        ...completeDecision,
        previewEvidence,
        status: "preview_verified",
      }).status
    ).toBe("preview_verified");
    expect(() =>
      parseErrorMonitoringReadiness({
        ...completeDecision,
        previewEvidence: {
          ...previewEvidence,
          target: { ...previewEvidence.target, revision: "b".repeat(39) },
        },
        status: "preview_verified",
      })
    ).toThrow("exact 40-character Git revision");
    expect(() =>
      parseErrorMonitoringReadiness({
        ...completeDecision,
        previewEvidence: {
          ...previewEvidence,
          target: {
            ...previewEvidence.target,
            id: "preview-other-deployment-monitoring",
          },
        },
        status: "preview_verified",
      })
    ).toThrow("must bind the elegant-bullfrog-454 Convex deployment identity");
    expect(() =>
      parseErrorMonitoringReadiness({
        ...completeDecision,
        previewEvidence: {
          ...previewEvidence,
          syntheticChecks: previewEvidence.syntheticChecks.slice(1),
        },
        status: "preview_verified",
      })
    ).toThrow("every synthetic check");
  });
});
