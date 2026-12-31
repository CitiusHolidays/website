import { describe, expect, test } from "bun:test";
import { Cause, Deferred, Duration, Effect, Exit, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { assertProductionTestEffectIsRedacted } from "../productionTestLab";
import {
  DryRunProbe,
  PRODUCTION_TEST_RECIPES,
  RecipeProbeFailure,
  runProductionTestRecipes,
} from "./productionTestRecipes";

describe("Production Test Lab recipe orchestration", () => {
  test("rejects sensitive values before recording Test Lab evidence", () => {
    expect(() => assertProductionTestEffectIsRedacted("recipient=person@example.com")).toThrow();
    expect(() => assertProductionTestEffectIsRedacted("token=customer-secret")).toThrow();
    expect(() => assertProductionTestEffectIsRedacted("card 4111 1111 1111 1111")).toThrow();
    expect(() =>
      assertProductionTestEffectIsRedacted("Provider request suppressed; recipient=redacted")
    ).not.toThrow();
  });

  test("registers only major side-effect-free capabilities", () => {
    expect(PRODUCTION_TEST_RECIPES.map((recipe) => recipe.id)).toEqual([
      "inbound_leads",
      "auth_email",
      "crm_notifications",
      "concierge",
      "journey_planner",
      "cashfree_new_order",
      "document_preview",
      "sacred_bharat_publication",
      "scheduled_job:anonymise_past_travellers",
      "scheduled_job:check_cl_sl_leave_lapse",
      "scheduled_job:cleanup_ai_runtime",
      "scheduled_job:cleanup_passenger_exports",
      "scheduled_job:cleanup_portal_rate_limits",
      "scheduled_job:cleanup_sacred_bharat_rate_limits",
      "scheduled_job:issue_pending_booking_invoices",
      "scheduled_job:maintain_google_drive",
      "scheduled_job:purge_activity_logs",
      "scheduled_job:purge_commercial_files",
      "scheduled_job:purge_customer_app_sign_in_links",
      "scheduled_job:purge_field_passport_audit",
      "scheduled_job:purge_inactive_customer_accounts",
      "scheduled_job:purge_office_check_ins",
      "scheduled_job:purge_old_feedback",
      "scheduled_job:purge_passport_name_scans",
      "scheduled_job:purge_passport_scans",
      "scheduled_job:purge_unconverted_enquiries",
      "scheduled_job:reconcile_crm_metrics",
      "scheduled_job:reconcile_list_search",
      "scheduled_job:reconcile_proposal_links",
      "scheduled_job:reconcile_proposal_relations",
      "scheduled_job:reconcile_query_commercial",
      "scheduled_job:retire_financial_records",
      "scheduled_job:run_workflow_nudges",
      "scheduled_job:stamp_finished_trips",
    ]);
  });

  test("reports Passed, Failed, and Skipped and always runs cleanup", async () => {
    const cleaned: string[] = [];
    const layer = Layer.succeed(
      DryRunProbe,
      DryRunProbe.of({
        cleanup: (recipe) => Effect.sync(() => cleaned.push(recipe.id)),
        run: (recipe) => {
          if (recipe.id === "auth_email") {
            return Effect.fail(
              new RecipeProbeFailure({ detail: "Template contract failed", recipeId: recipe.id })
            );
          }
          return Effect.succeed(
            recipe.id === "concierge"
              ? {
                  detail: "Paused by live feature controls",
                  recordedEffects: [],
                  status: "skipped" as const,
                }
              : {
                  detail: "Dry-run contract passed",
                  recordedEffects: [`${recipe.id} recording boundary reached`],
                  status: "passed" as const,
                }
          );
        },
      })
    );

    const result = await Effect.runPromise(
      runProductionTestRecipes(["inbound_leads", "auth_email", "concierge"]).pipe(
        Effect.provide(layer)
      )
    );

    expect(result.map((entry) => entry.status)).toEqual(["passed", "failed", "skipped"]);
    expect(result.every((entry) => entry.cleanup === "passed")).toBe(true);
    expect(result[0]?.steps.map((step) => step.status)).toEqual([
      "passed",
      "passed",
      "passed",
      "passed",
    ]);
    expect(result[0]?.recordedEffects).toContain("inbound_leads recording boundary reached");
    expect(cleaned).toEqual(["inbound_leads", "auth_email", "concierge"]);
  });

  test("continues independent recipes when one cleanup fails", async () => {
    const ran: string[] = [];
    const layer = Layer.succeed(
      DryRunProbe,
      DryRunProbe.of({
        cleanup: (recipe) =>
          recipe.id === "inbound_leads"
            ? Effect.fail(new RecipeProbeFailure({ detail: "Cleanup failed", recipeId: recipe.id }))
            : Effect.void,
        run: (recipe) =>
          Effect.sync(() => {
            ran.push(recipe.id);
            return {
              detail: "Reached recording boundary",
              recordedEffects: [`${recipe.id} recording boundary reached`],
              status: "passed" as const,
            };
          }),
      })
    );

    const result = await Effect.runPromise(
      runProductionTestRecipes(["inbound_leads", "auth_email"]).pipe(Effect.provide(layer))
    );

    expect(result.map((entry) => entry.status)).toEqual(["failed", "passed"]);
    expect(ran).toEqual(["inbound_leads", "auth_email"]);
  });

  test("times out a stalled boundary, interrupts it, and still performs cleanup", async () => {
    const cleaned: string[] = [];
    const layer = Layer.succeed(
      DryRunProbe,
      DryRunProbe.of({
        cleanup: (recipe) => Effect.sync(() => cleaned.push(recipe.id)),
        run: () => Effect.never,
      })
    );

    const [result] = await Effect.runPromise(
      runProductionTestRecipes(["concierge"], { timeoutMs: 1 }).pipe(Effect.provide(layer))
    );

    expect(result).toMatchObject({ cleanup: "passed", status: "failed" });
    expect(result?.steps.find((step) => step.id === "record-effects")?.status).toBe("skipped");
    expect(cleaned).toEqual(["concierge"]);
  });

  test("cleans up on parent interruption without starting later recipes", async () => {
    const ran: string[] = [];
    const cleaned: string[] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const layer = Layer.succeed(DryRunProbe, {
          cleanup: (recipe) =>
            Effect.sleep(5).pipe(Effect.andThen(Effect.sync(() => cleaned.push(recipe.id)))),
          run: (recipe) =>
            Effect.sync(() => ran.push(recipe.id)).pipe(
              Effect.andThen(Deferred.succeed(started, undefined)),
              Effect.andThen(Effect.never)
            ),
        });
        const runner = yield* Effect.forkChild(
          runProductionTestRecipes(["concierge", "auth_email"]).pipe(Effect.provide(layer))
        );
        yield* Deferred.await(started);
        const interruption = yield* Effect.forkChild(Fiber.interrupt(runner));
        yield* TestClock.adjust(Duration.millis(4));
        expect(cleaned).toEqual([]);
        yield* TestClock.adjust(Duration.millis(1));
        yield* Fiber.join(interruption);
        const outcome = yield* Fiber.await(runner);
        expect(Exit.isFailure(outcome) && Cause.hasInterrupts(outcome.cause)).toBe(true);
      }).pipe(Effect.provide(TestClock.layer()))
    );
    expect(ran).toEqual(["concierge"]);
    expect(cleaned).toEqual(["concierge"]);
  });

  test("cleans up a synchronous probe construction defect and continues independent recipes", async () => {
    const cleaned: string[] = [];
    const layer = Layer.succeed(DryRunProbe, {
      cleanup: (recipe) => Effect.sync(() => cleaned.push(recipe.id)),
      run: (recipe) => {
        if (recipe.id === "concierge") {
          throw new Error("Probe construction failed");
        }
        return Effect.succeed({
          detail: "Validated",
          recordedEffects: [],
          status: "passed" as const,
        });
      },
    });
    const results = await Effect.runPromise(
      runProductionTestRecipes(["concierge", "auth_email"]).pipe(Effect.provide(layer))
    );
    expect(results.map((result) => result.status)).toEqual(["failed", "passed"]);
    expect(results[0]?.cleanup).toBe("passed");
    expect(cleaned).toEqual(["concierge", "auth_email"]);
  });

  test("bounds stalled cleanup and measures probe plus cleanup with the supplied clock", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const layer = Layer.succeed(DryRunProbe, {
          cleanup: (recipe) => (recipe.id === "concierge" ? Effect.never : Effect.sleep(5)),
          run: () =>
            Effect.sleep(5).pipe(
              Effect.as({ detail: "Validated", recordedEffects: [], status: "passed" as const })
            ),
        });
        const runner = yield* Effect.forkChild(
          runProductionTestRecipes(["concierge", "auth_email"], { timeoutMs: 10 }).pipe(
            Effect.provide(layer)
          )
        );
        yield* TestClock.adjust(Duration.millis(25));
        const results = yield* Fiber.join(runner);
        expect(
          results.map(({ status, cleanup, durationMs }) => ({ cleanup, durationMs, status }))
        ).toEqual([
          { cleanup: "failed", durationMs: 15, status: "failed" },
          { cleanup: "passed", durationMs: 10, status: "passed" },
        ]);
      }).pipe(Effect.provide(TestClock.layer()))
    );
  });

  test("reports synchronous cleanup construction defects and continues independent recipes", async () => {
    const layer = Layer.succeed(DryRunProbe, {
      cleanup: (recipe) => {
        if (recipe.id === "concierge") {
          throw new Error("Cleanup construction failed");
        }
        return Effect.void;
      },
      run: () =>
        Effect.succeed({ detail: "Validated", recordedEffects: [], status: "passed" as const }),
    });
    const results = await Effect.runPromise(
      runProductionTestRecipes(["concierge", "auth_email"]).pipe(Effect.provide(layer))
    );
    expect(results.map(({ status, cleanup }) => ({ cleanup, status }))).toEqual([
      { cleanup: "failed", status: "failed" },
      { cleanup: "passed", status: "passed" },
    ]);
  });
});
