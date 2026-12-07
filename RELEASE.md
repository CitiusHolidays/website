# Release operations

This file is the repository-owned release contract. It records commands and expected scopes; it
does not assert that Vercel, GitHub, Convex, DNS, or provider dashboards are already configured.

The complete local change summary and dated evidence snapshots are in
[`docs/WORKING_TREE_CHANGES.md`](docs/WORKING_TREE_CHANGES.md). Those entries record the last known
result for their stated date and commit; they are not current proof. Vercel/Convex deployment and
live browser checks remain separate external activation work.

The historical `7fa38a0` checkpoint introduced Staff Workspace scale and retry safety. Its bounded
route budgets, source-hash freshness rule, replay-safe command IDs, durable import/export operations,
and notification delivery ledger are described in
[`docs/STAFF_WORKSPACE_PERFORMANCE.md`](docs/STAFF_WORKSPACE_PERFORMANCE.md).

## Environment ownership

[`config/environment.manifest.json`](config/environment.manifest.json) is the canonical key-only
manifest. [`.env.example`](.env.example) is the blank local template. Values must never be added to
either file.

| Manifest scope | Where the value belongs |
| --- | --- |
| `browser` | Next.js/Vercel environment. Every key is intentionally browser-visible. Never put a secret in a `NEXT_PUBLIC_*` key. |
| `nextServer` | Next.js server/Vercel environment only. |
| `convexRuntime` | The selected Convex deployment's environment settings. Preview and production are separate. |
| `ciDeploy` | Vercel secret or platform/Convex CLI-provided value. |
| `oneTimeOperations` | Convex environment only while the reviewed maintenance/bootstrap operation needs it; rotate or remove afterward when safe. |

Keys listed in more than one scope must be configured in each runtime that consumes them.
`AI_RUNTIME_SECRET` and `PAYMENT_MUTATION_SECRET` must match between Next.js and the corresponding
Convex deployment. URL values must include `http://` or `https://` and must identify the actual
preview or production frontend origin. `NODE_ENV`, `VERCEL_ENV`, and local `CONVEX_DEPLOYMENT` are
normally supplied by the platform or Convex CLI rather than entered by hand.

Error monitoring keys are optional and off by default: `NEXT_PUBLIC_SENTRY_DSN` (browser),
`SENTRY_DSN` (Next server), and the build-only trio `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, and
`SENTRY_PROJECT` for private source-map upload (all three or none). `SENTRY_SYNTHETIC_CHECK_SECRET`
belongs in Vercel Preview only. `NEXT_PUBLIC_SENTRY_ENVIRONMENT` and `NEXT_PUBLIC_SENTRY_RELEASE`
are worked out by `next.config.mjs`; leave them unset. Set Sentry keys in Preview first; setting
them in Production is the separate activation step in
[`docs/ERROR_MONITORING_READINESS.md`](docs/ERROR_MONITORING_READINESS.md).

The Vercel build entrypoint preserves the existing Preview deploy path. For a Production build, it
requires Vercel's exact 40-character `VERCEL_GIT_COMMIT_SHA`, runs the integrated frontend build and
Convex deployment command, then updates that selected Convex deployment's
`OPERATIONAL_CONTROL_SOURCE_REVISION` and `VERCEL_ENV=production` together. That final environment
write is separate from deploying code and needs the corresponding capability on the selected
credential. The credential guidance below distinguishes that requirement from hosted verification.
GitHub's prebuilt Production workflow supplies the gated SHA explicitly because prebuilt builds
cannot assume Vercel system variables. The human-recognizable `OPERATIONAL_CONTROL_TARGET_ID`
remains one-time target configuration.

Before activation, compare the key names in the manifest with Vercel Preview, Vercel Production,
the Convex preview defaults, and the Convex production deployment. Compare names and presence only;
do not paste values into logs or tickets.

Authenticated Preview evidence additionally requires the ignored approved-target manifest and
Vercel runtime identity to agree on the exact 40-character Git revision. The same manifest binds a
SHA-256 fingerprint of the local deployable Convex source closure to a code-baked marker returned by
the protected Convex Preview identity endpoint. Both checks must pass before setup or seed writes;
an environment-only revision label is not deployment-bound Convex evidence.

## Local and hosted quality gates

`.github/workflows/hosted-quality.yml` runs `bun run quality:target-neutral`, the same required
credential-free quality command used by the local verifier, on pull requests, merge-queue
commits (`merge_group`), and `main`. That
shared command intentionally contains only the canonical zero-warning lint gate, application and
Convex typechecks, every target-neutral test, and coverage. Its
third-party actions are commit-pinned, its
permissions are read-only, and concurrency cancels superseded runs (each merge-queue entry has its
own ref, so queue runs never cancel each other). The Vercel deploy workflow acts only on
`pull_request` and `push` runs, so a merge-queue run is checked but never deployed. It never runs Convex
codegen/deploy, Vercel operations, authenticated browser tests, migrations, or provider commands.
Branch-rule status is an external setting and remains unverified; do not call this check required
until GitHub protection is inspected.

Tracked generated Convex API modules make the test suite clean-clone-safe. The hosted lane still
complements rather than replaces the broader local release gate because it has no target-bound
codegen, build, or authenticated non-production sessions. It records its exact Git revision and
scope in the job summary.

Before merging or deploying, run `bun run verify:local`. It performs frozen root and Studio
dependency installs so both lint configurations are available, then runs the same shared quality
command as Hosted Quality, stops on the first failure, and labels its local-only evidence with the
current commit and timestamp. Run
environment preflight, a fresh Convex codegen, the configured Next build,
deployment, and browser proof separately after identifying the exact target; a green local verifier
is not deployment or production proof.

The remaining checks are available without blocking every pull request. Run `bun run diff:check`
before commits or migration bundles, `bun run assets:check` when public assets change,
`bun run ai:config-check` with the target-specific environment preflight before deployment, and
dependency audits during dependency or security work. Run the standalone Studio frozen install,
build, and audit when `citius-blog` changes. Performance collection and `bun run performance:check`
are measurement evidence for performance work rather than a universal merge gate. Follow
[`docs/STAFF_WORKSPACE_PERFORMANCE.md`](docs/STAFF_WORKSPACE_PERFORMANCE.md) when a monitored read
or route lifecycle changes, and
[`docs/PUBLIC_RUNTIME_PERFORMANCE.md`](docs/PUBLIC_RUNTIME_PERFORMANCE.md) when a monitored public
route or hero-media policy changes.

Optional local feedback-loop evidence can be retained without telemetry:

```bash
bun run verify:local -- --metrics .scratch/dx-metrics/verify.json
```

For typed release-scope evidence, use `bun run verify:local -- --evidence auto`. The resulting
ignored JSON records the exact clean revision or dirty fingerprint, every local gate result, and
explicit `not_run` rows for push, deployment, migration, and public/authenticated smoke scopes. Its
human summary is generated from the same JSON; it is not a deployment record.

The JSON includes schema version, dirty revision fingerprint, gate IDs, monotonic durations,
outcomes, and the first failure/skipped reason. It never includes command output, environment
values, customer data, machine identity, or an upload destination. Measure several representative
runs before proposing any duration budget; do not skip, reorder, or parallelize gates to improve a
number.

Reproduce the Studio lane locally with
`cd citius-blog && bun install --frozen-lockfile && bun run build && bun audit --audit-level=high`.
The Sanity CLI itself runs under Node because Studio 6 requires Node 22.12 or newer; Bun remains the
package manager. See
[`docs/adr/0011-secure-the-standalone-sanity-studio.md`](docs/adr/0011-secure-the-standalone-sanity-studio.md).

The lint baseline is explicit in `config/release/lint-baseline.json`. Generated Convex surfaces are
excluded by `biome.json`. A rule family may be burned down and then recorded with
`bun run lint:ratchet:update`; the update command refuses to write while any family has increased.
Use `bun run lint:ratchet -- --family=lint/performance` to focus the reduction report without
weakening the repository-wide comparison.

The report-only dead-code inventory is pinned by `knip.jsonc` and
`config/release/deadcode-baseline.json`. Run `bun run deadcode` to triage and
`bun run deadcode:ratchet` to reject new findings. The update command can only
initialize or shrink the reviewed allowlist; Knip output is never deletion
authority. See `docs/DEAD_CODE_INVENTORY.md`.

First-party TypeScript commands expose `--help` without reading targets, starting
services, running audits, or writing evidence. `bun run help` derives the package
command inventory from `package.json`. Environment preflight requires an
explicit `--target preview|production`; help/list discovery never infers one.

Run `bun run diff:check` before committing a migration bundle. The atomic replacement manifest
lists entrypoints that may be deleted only when an allowed successor is present in the same
candidate change. The local command evaluates tracked, staged, and untracked state so the complete
working tree can be checked before staging.

To reproduce the committed-range check locally, provide an explicit base commit:
`DIFF_BASE=<base-sha> bun run diff:check`. Never infer a deployment or release base from an
unrelated local branch.

For a richer advisory review-load report, use
`bun run release:scope -- --base <base-sha>`. It reports commit typing, files/raw lines, ownership,
test ratio, renames/binaries, recent hotspots, tool/product mixing, and path-explained risk tags.
Its suggested commands remain target-neutral; the report reads Git metadata only and never reads
file contents, environment values, or deployment state.

For schema/data work, validate the target-explicit planning manifest with
`bun run migration:rehearsal -- --manifest <path>`. The planner only prints
blocked command templates; it has no execution mode and never reads a target or
secret. The protected snapshot lifecycle, exact Convex Preview/import flags,
content-free evidence contract, restore-loss warning, and Production authority
gate are defined in
[`docs/migrations/rehearsal.md`](docs/migrations/rehearsal.md).

`convex/crons.test.ts` is the local source proof for exactly thirteen unique internal registrations:
five UTC cron expressions and eight intervals, all with `{}` arguments. Its IST calendar
assertions prove the 31 March leave-lapse boundary. This does not prove the schedule is installed;
after an authorized deployment, separately confirm names, targets, and schedules in the named
Convex deployment dashboard.

## Agent-tool integration units

Broad synchronization under `.agents/skills/` or `.claude/skills/` should land
in a dedicated buildable, revertible commit or pull request, separate from
changes under `src/`, `convex/`, application configuration, or domain docs.
Generated/vendor-like bulk and hand-authored runtime files should be named
separately in the change description.

Path separation is advisory, not permission to split an atomic replacement into
broken commits. If a product change directly requires a hook or agent-tool
change, keep the unit buildable and add an **explicit coupling note** naming the
dependency and why separate reversion would be unsafe. Inspect the exact range
with `DIFF_BASE=<base-sha> bun run diff:check`; this local report never implies
publication or deployment.

## Preview and production deployment

Native Vercel Git builds and `Hosted Quality` are independent. `vercel.json` does not disable Git
deployments, so a Git push may start a Vercel build without waiting for GitHub Actions. The optional
`.github/workflows/vercel-deploy.yml` build-after-green path remains independently inert until
`VERCEL_CI_PREVIEW_ENABLED` or `VERCEL_CI_PRODUCTION_ENABLED` is explicitly set to `true` and the
matching GitHub environment has the required scoped Vercel credentials. Do not enable either path
while native Git deployment remains active unless duplicate deployments are intentional.

The Production job additionally requires a successful `push` run for `main` and the protected
`production` GitHub environment. Enabling these repository variables, secrets, environment rules,
or GitHub required checks is an external activation step; versioned source does not prove that any
of them is active.

The protected Vercel build command in `vercel.json` is:

```bash
bun config/release/vercel-convex-deploy.ts
```

The wrapper invokes `bunx convex deploy --cmd 'bun run build'`. The pinned Convex 1.46.0 CLI runs
`bun run build` with the selected Convex URLs, then pushes the backend. The package build runs
Convex code generation and typechecking before `next build`. Vercel publishes the frontend only
after its build command succeeds, so compatible backend code is active before the new frontend is
served. Both deployments are part of the same Git-triggered release path.

`CONVEX_DEPLOY_KEY` selects the Convex target:

- Vercel **Production** uses its existing production deployment-scoped credential. The complete
  wrapper performs code deployment and a release-identity environment update. Repository source
  does not establish the configured key's type or granted actions; preserve the existing credential
  while reviewing this candidate.
- Vercel **Preview** gets a project preview deploy key scoped only to Preview. Convex creates or
  reuses the branch preview deployment, whose data, functions, crons, and configuration are separate
  from production.
- Never expose either key to the browser, commit it, or share the production key with Preview.

The Production wrapper already on `main` runs `bunx convex env set --force` after the integrated
build/deploy command to stamp `OPERATIONAL_CONTROL_SOURCE_REVISION` and `VERCEL_ENV=production`.
Convex lists code deployment and environment modification as separate
[role actions](https://docs.convex.dev/team-management/role-actions): `deployment:deploy` and
`deployment:env:write`. Its [deploy-key documentation](https://docs.convex.dev/cli/deploy-key-types)
allows selecting a key's permitted actions. The label "production deploy key" alone does not prove
that the configured key is restricted to deploying code.

The earlier deploy-only instruction did not describe every operation in this existing wrapper.
That documentation mismatch is not evidence that the established pipeline fails. No live
permission rejection has been observed here. If the metadata update is rejected, the wrapper
fails the Vercel build after the backend command may already have succeeded; the local fake-CLI
test proves this conditional failure handling, not the production key's permissions.

Keep the established integrated pipeline and credential unchanged for this candidate. Verify the
intended hosted target and existing successful build/metadata outcome through authorized evidence.
Do not widen permissions, rotate keys, remove the stamp, or introduce a release-identity redesign
solely to reconcile the old documentation. Live Feature Controls and Production Test Lab use that
identity for target checks and audit evidence. If a future decision intentionally restricts the
credential to `deployment:deploy` alone, separately review how to preserve accurate identity
without an environment write before making that restriction.

The optional CI workflow pulls the target-specific Vercel environment before `vercel build`, so
the wrapper receives the Preview or Production Convex deploy key from that target. The integrated
command follows Convex's [Vercel hosting](https://docs.convex.dev/production/hosting/vercel),
[deploy command](https://docs.convex.dev/cli/reference/deploy), and
[deploy-key](https://docs.convex.dev/cli/deploy-key-types) contracts.

Vercel's checked-in `buildCommand` overrides the dashboard Build Command when this configuration
file is used, according to [Vercel's configuration reference](https://vercel.com/docs/project-configuration/vercel-json#buildcommand).
Before release, verify the actual Vercel project, connected repository, Production branch, root
directory, candidate revision, and observed build command. Confirm that its Production Convex
target is the intended deployment without retrieving or displaying deploy-key values. Source
configuration alone does not establish those project associations.

## Activation checklist

1. Confirm the current release commit and retain the previous known-good commit identifier.
2. Confirm backup/restore readiness and use widen-migrate-narrow for stored-value/schema changes.
3. Run `bun run verify:local -- --evidence auto` for the exact candidate revision. Treat
   [`docs/WORKING_TREE_CHANGES.md`](docs/WORKING_TREE_CHANGES.md) only as dated historical context.
4. Configure manifest keys independently for Preview and Production; verify auth callback origins,
   mail sender/domain, payment webhooks, CAPTCHA, and Convex runtime values, including the
   `CITIUS_INVOICE_*` booking-invoice keys and the deploy notes in
   [`docs/BOOKING_EMAILS_AND_INVOICES.md`](docs/BOOKING_EMAILS_AND_INVOICES.md).
5. Only if the optional GitHub deployment workflow is explicitly selected, configure its
   `preview` and `production` environments with scoped `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and
   `VERCEL_PROJECT_ID` secrets. Protect Production with required reviewers and restrict it to
   `main`. This setup is not required for the native Vercel Git deployment path.
6. Make `Target-neutral quality` the exact required GitHub check for pull requests and `main`, then
   verify cancelled, skipped, and missing results do not satisfy the rule.
7. Keep `VERCEL_CI_PREVIEW_ENABLED` and `VERCEL_CI_PRODUCTION_ENABLED` false while native Vercel Git
   deployment remains the selected independent build path.
8. Retain the separately authorized build and smoke evidence for the selected release path.
   When using Preview evidence, verify its frontend points to the preview Convex deployment and
   that it does not contain production data.
9. Run any reviewed one-time migration against the intended deployment explicitly. Never infer the
   target from a local shell session.
10. With fresh Production approval, release through the established deployment path after
    exact-candidate quality, workflow, and authorized hosted-target verification.
    Keep optional CI flags false for native Git deployment. Enabling the optional workflow requires
    its own approval; it stages Production artifacts with `--skip-domain` and does not authorize
    domain promotion.
11. After production activation, verify auth, one read/write CRM smoke path, mail, payment webhook
   health, AI terminal states, logs, and scheduled jobs without using destructive test data.

## Rollback

1. Stop further promotion and record the failing frontend and Convex deployment identifiers.
2. Roll the frontend back to the previous known-good Vercel deployment or redeploy that commit.
3. From the same known-good commit, run the protected Convex-aware command with the production key
   only after reviewing schema compatibility. Redeploying code does not undo data migrations.
4. For bad data, prefer a reviewed forward repair. Restore a backup only with explicit production
   authority and a tested restore plan.
5. Restore or rotate environment values separately when configuration caused the incident.
6. Repeat the production smoke checks and document the incident before reactivation.

If a third-party action is consuming quota uncontrollably, Convex can be paused from the dashboard,
but pausing rejects new function calls and skips crons; use it only as an explicit incident decision,
not as the normal rollback path.

## Live settings still unknown

Until separately inspected, the repository does not confirm Vercel project/root-directory
associations or environment presence, Convex key scope and preview defaults, backup schedules,
GitHub branch rules,
custom-domain/auth callback settings, webhook endpoints, or provider-side activation. These are
manual/external release steps, not evidence gaps that local code can truthfully close.
