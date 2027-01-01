import { Cause, Clock, Context, Effect, Exit, Ref, Schema } from "effect";
import {
  SCHEDULED_JOBS,
  type ScheduledJob,
  scheduledJobControlKey,
} from "../../operationalScheduledJobs";
import type { OperationalControlKey } from "./operationalControls";

type CoreProductionTestRecipeId =
  | "inbound_leads"
  | "auth_email"
  | "crm_notifications"
  | "concierge"
  | "journey_planner"
  | "cashfree_new_order"
  | "document_preview"
  | "sacred_bharat_publication";

export type ProductionTestRecipeId = CoreProductionTestRecipeId | `scheduled_job:${ScheduledJob}`;

/** Recipe of the payment provider used before Cashfree: only stored runs still name it. */
export type RecordedProductionTestRecipeId = ProductionTestRecipeId | "razorpay_new_order";

export interface ProductionTestRecipe {
  controls: readonly OperationalControlKey[];
  description: string;
  id: ProductionTestRecipeId;
  kind: CoreProductionTestRecipeId | "scheduled_job";
  label: string;
  scheduledJob?: ScheduledJob;
}

const CORE_PRODUCTION_TEST_RECIPES = [
  {
    controls: ["inbound.crm_intake"],
    description: "Checks that a new enquiry can be taken in. No lead or notification is created.",
    id: "inbound_leads",
    kind: "inbound_leads",
    label: "Inbound leads",
  },
  {
    controls: ["email.auth.verification", "email.auth.password_reset", "email.auth.staff_setup"],
    description: "Checks the emails about accounts and passwords. No email is sent.",
    id: "auth_email",
    kind: "auth_email",
    label: "Authentication email",
  },
  {
    controls: ["notifications.crm_bell", "email.crm_workflow"],
    description: "Checks who would be told about CRM updates. Nobody is notified.",
    id: "crm_notifications",
    kind: "crm_notifications",
    label: "CRM notifications",
  },
  {
    controls: ["ai.concierge"],
    description: "Checks that the Concierge can take a question. No AI is called.",
    id: "concierge",
    kind: "concierge",
    label: "Citius Concierge",
  },
  {
    controls: ["ai.journey_planner"],
    description: "Checks that the Journey Planner can take a request. No AI is called.",
    id: "journey_planner",
    kind: "journey_planner",
    label: "Journey Planner",
  },
  {
    controls: ["payments.cashfree_new_order"],
    description: "Checks that a new payment can be prepared. No order or booking is created.",
    id: "cashfree_new_order",
    kind: "cashfree_new_order",
    label: "New Cashfree order",
  },
  {
    controls: ["files.document_preview_preparation"],
    description: "Checks that a file can be prepared. Nothing is uploaded or converted.",
    id: "document_preview",
    kind: "document_preview",
    label: "Document preview",
  },
  {
    controls: ["public.sacred_bharat_001"],
    description: "Checks whether it is shown or hidden. No player activity is recorded.",
    id: "sacred_bharat_publication",
    kind: "sacred_bharat_publication",
    label: "Sacred Bharat / 001",
  },
] as const satisfies readonly ProductionTestRecipe[];

function scheduledJobLabel(job: ScheduledJob) {
  return job
    .split("_")
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");
}

export const PRODUCTION_TEST_RECIPES: readonly ProductionTestRecipe[] = [
  ...CORE_PRODUCTION_TEST_RECIPES,
  ...SCHEDULED_JOBS.map(
    (scheduledJob): ProductionTestRecipe => ({
      controls: [scheduledJobControlKey(scheduledJob)],
      description: "Checks that this job can start. It changes nothing.",
      id: `scheduled_job:${scheduledJob}`,
      kind: "scheduled_job",
      label: `Scheduled job — ${scheduledJobLabel(scheduledJob)}`,
      scheduledJob,
    })
  ),
];

const RECIPE_BY_ID = new Map(
  PRODUCTION_TEST_RECIPES.map((recipe): [RecordedProductionTestRecipeId, ProductionTestRecipe] => [
    recipe.id,
    recipe,
  ])
);

/** Undefined for a recipe that only stored runs still name. */
export function registeredProductionTestRecipe(recipeId: RecordedProductionTestRecipeId) {
  return RECIPE_BY_ID.get(recipeId);
}

export class RecipeProbeFailure extends Schema.TaggedError<RecipeProbeFailure>(
  "RecipeProbeFailure"
)("RecipeProbeFailure", {
  detail: Schema.String,
  recipeId: Schema.String,
}) {}

interface DryRunProbeService {
  cleanup: (recipe: ProductionTestRecipe) => Effect.Effect<void, RecipeProbeFailure>;
  run: (
    recipe: ProductionTestRecipe
  ) => Effect.Effect<
    { detail: string; recordedEffects: string[]; status: "passed" | "skipped" },
    RecipeProbeFailure
  >;
}

export class DryRunProbe extends Context.Service<DryRunProbe, DryRunProbeService>()(
  "@citius/ProductionTestLab/DryRunProbe"
) {}

export interface ProductionTestRecipeResult {
  cleanup: "failed" | "passed";
  detail: string;
  durationMs: number;
  label: string;
  recipeId: RecordedProductionTestRecipeId;
  recordedEffects: string[];
  status: "failed" | "passed" | "skipped";
  steps: Array<{
    detail: string;
    id: string;
    label: string;
    status: "failed" | "passed" | "skipped";
  }>;
}

function failureDetail(exit: Exit.Exit<unknown, unknown>) {
  return Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "It failed without saying why.";
}

interface ProbeOutcome {
  detail: string;
  recordedEffects: string[];
  status: "passed" | "skipped";
}

function unregisteredRecipeResult(
  recipeId: RecordedProductionTestRecipeId,
  durationMs: number
): ProductionTestRecipeResult {
  return {
    cleanup: "passed",
    detail: "This version of the CRM no longer has this check.",
    durationMs,
    label: recipeId,
    recipeId,
    recordedEffects: [],
    status: "failed",
    steps: [
      {
        detail: "This version of the CRM no longer has this check.",
        id: "recipe-registration",
        label: "Find the check",
        status: "failed",
      },
    ],
  };
}

function failedRecipeResult(
  recipe: ProductionTestRecipe,
  recipeId: RecordedProductionTestRecipeId,
  durationMs: number,
  outcome: Exit.Exit<ProbeOutcome, unknown>,
  cleanup: Exit.Exit<void, unknown>
): ProductionTestRecipeResult {
  const cleanupStatus = Exit.isSuccess(cleanup) ? "passed" : "failed";
  const detail = failureDetail(outcome);
  return {
    cleanup: cleanupStatus,
    detail,
    durationMs,
    label: recipe.label,
    recipeId,
    recordedEffects: [],
    status: "failed",
    steps: [
      {
        detail: "The check is known and its test data is valid.",
        id: "validate-input",
        label: "Prepare the check",
        status: "passed",
      },
      {
        detail,
        id: "safe-boundary",
        label: "Try the feature without sending or saving",
        status: "failed",
      },
      {
        detail: "Not reached, because the step before it failed.",
        id: "record-effects",
        label: "Note what would have happened",
        status: "skipped",
      },
      {
        detail: cleanupStatus === "passed" ? "Done." : failureDetail(cleanup),
        id: "cleanup",
        label: "Clear the test data",
        status: cleanupStatus,
      },
    ],
  };
}

function completedRecipeResult(
  recipe: ProductionTestRecipe,
  recipeId: RecordedProductionTestRecipeId,
  durationMs: number,
  outcome: ProbeOutcome,
  cleanup: Exit.Exit<void, unknown>
): ProductionTestRecipeResult {
  const cleanupStatus = Exit.isSuccess(cleanup) ? "passed" : "failed";
  return {
    cleanup: cleanupStatus,
    detail: outcome.detail,
    durationMs,
    label: recipe.label,
    recipeId,
    recordedEffects: outcome.recordedEffects,
    status: cleanupStatus === "failed" ? "failed" : outcome.status,
    steps: [
      {
        detail: "The check is known and its test data is valid.",
        id: "validate-input",
        label: "Prepare the check",
        status: "passed",
      },
      {
        detail: outcome.detail,
        id: "safe-boundary",
        label: "Try the feature without sending or saving",
        status: outcome.status,
      },
      {
        detail:
          outcome.status === "passed"
            ? `${outcome.recordedEffects.length} ${outcome.recordedEffects.length === 1 ? "action" : "actions"} noted, none carried out.`
            : "Left out, because the feature is off.",
        id: "record-effects",
        label: "Note what would have happened",
        status: outcome.status,
      },
      {
        detail: cleanupStatus === "passed" ? "Done." : failureDetail(cleanup),
        id: "cleanup",
        label: "Clear the test data",
        status: cleanupStatus,
      },
    ],
  };
}

function runProductionTestRecipe(
  recipeId: RecordedProductionTestRecipeId,
  probe: DryRunProbeService,
  timeoutMs: number
): Effect.Effect<ProductionTestRecipeResult> {
  return Effect.gen(function* () {
    const recipe = RECIPE_BY_ID.get(recipeId);
    if (!recipe) {
      return unregisteredRecipeResult(recipeId, 0);
    }
    const startedAt = yield* Clock.monotonicTimeNanos;
    const cleanupResult = yield* Ref.make<Exit.Exit<void, RecipeProbeFailure | Cause.TimeoutError>>(
      Exit.void
    );
    const outcome = yield* Effect.suspend(() => probe.run(recipe)).pipe(
      Effect.timeout(timeoutMs),
      Effect.exit,
      Effect.ensuring(
        Effect.suspend(() => probe.cleanup(recipe)).pipe(
          Effect.timeout(timeoutMs),
          Effect.exit,
          Effect.flatMap((result) => Ref.set(cleanupResult, result))
        )
      )
    );
    const cleanup = yield* Ref.get(cleanupResult);
    const durationMs = Number((yield* Clock.monotonicTimeNanos) - startedAt) / 1_000_000;
    return Exit.isFailure(outcome)
      ? failedRecipeResult(recipe, recipeId, durationMs, outcome, cleanup)
      : completedRecipeResult(recipe, recipeId, durationMs, outcome.value, cleanup);
  });
}

export function runProductionTestRecipes(
  recipeIds: readonly RecordedProductionTestRecipeId[],
  options: { timeoutMs?: number } = {}
) {
  const timeoutMs = options.timeoutMs ?? 5000;
  return Effect.gen(function* () {
    const probe = yield* DryRunProbe;
    return yield* Effect.forEach(
      recipeIds,
      (recipeId) => runProductionTestRecipe(recipeId, probe, timeoutMs),
      { concurrency: 1 }
    );
  });
}
