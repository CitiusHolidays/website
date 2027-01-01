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
`pull_request` and `push` runs, so a merge-queue run is checked but never deployed. It also calls
`signed-in-crm.yml`, which signs in as every staff role on a throwaway backend, and `Required quality`
fails unless that passed. It never runs Convex codegen, deploys to a hosted target, or runs Vercel
operations, migrations, or provider commands.
Branch-rule status is an external setting and remains unverified; do not call this check required
until GitHub protection is inspected.

Tracked generated Convex API modules make the test suite clean-clone-safe. The hosted lane still
complements rather than replaces the broader local release gate because it has no target-bound
codegen or build, and no session on a hosted target. It records its exact Git revision and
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

## Releasing the fix for stuck staff emails

From 22 October 2026 every CRM email to two or more people stayed in the queue, and website enquiries
were refused. Every command that names `--prod` acts on live data: run it only with the owner's yes
for that step.

1. Take a Convex backup. Pick a time when staff may get up to a day's emails at once.
2. Merge. No index or schema change is part of it.
   From this moment no email that waited 24 hours or more can be sent: sending checks that first.
   Emails younger than 24 hours leave by themselves within a minute, about two a second. Older ones
   lie still in the queue until step 4, and nothing is lost if that waits.
3. Send one enquiry through `/contact`, marked as a test. Good: the form thanks you, and the enquiry
   is in the CRM. If "Inbound mailbox copy" was switched off as a stop-gap, switch it on first, in
   Settings, Live Feature Controls.
4. Count what is left; this only reads, and shows numbers only:

   ```bash
   bunx convex run --prod crm/notificationEmailRepair:countStuckEmails '{}'
   ```

   `oldWaiting` are emails that will be dropped, `doubledEvents` are summaries that will be joined.
   `freshWaiting` goes to 0 by itself. Show the numbers to the owner and go on only with a yes:

   ```bash
   bunx convex run --prod crm/notificationEmailRepair:repairStuckEmails '{"confirm": "drop the old emails"}'
   ```

   Good: under `after`, `"doubledEvents": 0` and `"oldWaiting": 0`. It sends nothing, and running it
   again is safe. Without the exact words it changes nothing.
5. Look at the Convex log. Good: no more `unique() query returned more than one result`.

If it goes wrong, roll back the site only. Do not put the old Convex code back: it would double the
summaries again and refuse website enquiries.

## Releasing the redesigned Staff Workspace

One merge of the redesign goes live with these steps. Every command that names `--prod` acts on live
data: run it only with the owner's yes for that step. Row counts and running times on Production are
not known beforehand.

Convex always goes live before the site. The deploy command publishes the backend first and the site
only after its build succeeds, and the new backend still answers pages and phone apps from before
the release.

### Before

1. Take a Convex backup. Write down the Vercel production deployment that is live now; step 8 needs
   it.
2. Pick a quiet hour. Tell staff to reload the CRM afterwards. A page opened before the release
   cannot reject an expense: it has no field for the reason, so it says "Say why this expense is
   rejected" and saves nothing.
   Tell tour managers that a change to the whole trip, such as its hotels or a PNR that several
   groups share, goes through the trip's Operations or Ticketing owner.
3. Merge. The deploy waits while 28 new indexes on 12 existing tables are built.
   Good: the Vercel deployment is Ready and Convex shows the new functions.

### After, in this order

4. Bring the stored totals to the new rules. Look first; this only reads:

   ```bash
   bunx convex run --prod crm/metricAudit:compareStoredTotals '{}'
   ```

   Good: `"duplicatePeriods": 0` and `"wrongAmounts": 0`. With `"pendingChanges": true`, run it again
   after a minute. If either number stays above 0, go to "When a stored total is wrong" and leave out
   the next command, because it does not mend them.

   ```bash
   bunx convex run --prod crm/metricAggregates:reconcileAll '{"force": true}'
   ```

   Good: `"alreadyRunning": false` and `"scheduled": 1` or `2`. If it says `"alreadyRunning": true`,
   wait and run it again. Totals stay visible while it works, and the home may say that they may be
   out of date. Then see whether it has ended; this only reads:

   ```bash
   bunx convex run --prod crm/metricAggregates:recountProgress '{}'
   ```

   Good: `"state": "finished"`, with a `generation` that is not lower than the one the recount
   answered. Go on only then: the comparison of step 5 also looks clean after half a recount.
   - `"running"`: wait. `sourcesDone` goes to 10.
   - `"stopped"`: it broke off, and nothing goes on with it by itself. Look at the Convex log for the
     failing step, then run the recount with `'{"force": true}'` again; it starts from the first
     record and counts nothing twice.
   - `sourcesDone` stands still for some minutes while it says `"running"`: it has probably broken
     off. It says `"stopped"` one hour after `lastStepAt`. Until then the recount answers
     `"alreadyRunning": true` and does not start again.

   This step is needed. The 15-minute job skips records that have not changed, so without it old
   USD, AED and other foreign expenses stay inside the INR totals, old Queries stay in the wrong
   stage on the home, and "Expense approvals due" still counts drafts.
5. When it says `"finished"`, compare again with the first command of step 4.
   Good: `"duplicatePeriods": 0`, `"wrongAmounts": 0`, `"pendingChanges": false`. If not, run it once
   more, because a record saved meanwhile can look like a difference. Then go to "When a stored total
   is wrong".
6. When the owner wants invite emails for the customer app: Settings, Live Feature Controls, set
   "Customer app invite emails" to normal. Until then staff see "Invite emails are switched off.
   Nothing was sent", and copied links work.
7. Smoke test: sign in, open Home, Finance, a Job Card and one link from an email. Create one Query.
   Reject one test expense with a reason.
   Good: each page opens with its figures, and the rejection shows its reason.

### If it goes wrong

8. Roll back the **site only**: in Vercel, roll back to the deployment written down in step 1. Leave
   the new Convex running; the old site works with it. Staff then reject expenses from Approvals,
   which asks for a note.
9. Go back with the site only: in Vercel, roll back to the deployment that was live before this
   release, and leave Convex as it is. Do not deploy old Convex code: its schema refuses rows the new
   version has written, such as concierge answers and imported guests. If Convex itself is at fault,
   wait for a developer.

   Never revert the merge and deploy that either. The first Query created after the release carries
   `salesStageChangedAt` and `contractingStageChangedAt`, and an AI answer has `usedApprovedFacts` in
   `aiTelemetry`. The old schema has none of these, so Convex refuses it and the build fails with the
   new version still live. If the totals are being cleared and rebuilt, let that end first.

### When a stored total is wrong

A forced recount only adds differences to what is stored, so it cannot mend a total that is already
wrong or a month that is stored twice.

1. Compare first (step 4). Keep the output: `examples` names the periods and both amounts.
2. Show it to the owner. Go on only with the owner's yes. Until the command ends, Finance shows no
   totals and Home, Ticketing and Reports say theirs are not complete, so pick a quiet hour.
3. Clear and rebuild:

   ```bash
   bunx convex run --prod crm/metricRebuild:clearAndRebuildStoredTotals '{"confirm": "clear and rebuild the stored totals"}'
   ```

   Good: `"started": true`. Without the exact words it changes nothing and says what to type. While
   an ordinary recount runs it refuses and says when to try again.
4. See how far it is:

   ```bash
   bunx convex run --prod crm/metricRebuild:rebuildProgress '{}'
   ```

   Good: `steps` grows, `sourcesDone` goes to 10, and `state` ends as `"finished"`. If `steps` stands
   still for some minutes, look at the Convex log for the failing step, then run the command of point
   3 again: it goes on from the last finished step. The 15-minute job does the same.
5. Compare again. Good: `"duplicatePeriods": 0` and `"wrongAmounts": 0`. This replaces the forced
   recount of step 4, because every record was counted under the new rules.

The command deletes only stored totals and their bookkeeping and never changes a business record.
Changes saved while it runs are counted once. Each step handles one page: 200 stored rows while it
clears, 20 records while it counts, 100 while it checks. With 10,000 records of each of the 10 kinds
that is 6,000 steps, 500 for their stored rows, and one for every 200 stored totals.

## Releasing Operations

**There is no way back to older code, only to the tested way back branch.** Once this version is used or
recounted, Convex refuses any older code, on live and on the test server. Every Vercel preview deploys its branch
to the test server. So bring every open pull request onto the new `main` before it deploys anything, or its
preview fails.

**The extras have to be right on live before this is merged.** With this deploy their own way back
(`crm/personalHashWayBack`) ends: it leads to code that Convex then refuses. Never run it after the merge. It
refuses by itself and changes nothing. Their rebuild can run again at any time; a second run changes nothing.

**Two new fields need nothing.** `travellers.lastChanges` (which press changed a value last, and what was there
before) and `roomFillRuns.undonePeople` (how many people the way back of a room press has taken out so far) are
both optional and start empty. No command, no backfill: a row gets them with its next change. What was changed
before this deploy has no mark, so its press cannot be taken back.

To do, Trips, Calendar, trip passports and automatic rooms. The branch for the way back has to be ready
before the merge. It is `work/citius-feat1/build-visa-ops-way-back`; take its newest commit. `docs/WAY_BACK.md`
there says how to use it. `bun test
config/release/way-back-schema.test.ts` has to pass first; it compares the two databases.

After each step, what can come back:

| After step | The version before | The way back branch |
| --- | --- | --- |
| 2, deploy | Only until somebody opens Operations or saves a guest | Yes |
| 3, recount, and everything later | No, Convex refuses it | Yes |

1. Take a Convex backup. The step for the switches `main` added before (its own
   `migrateOperationalControlCatalog`, without `addKeys`) has to be done already, also for the three of
   Recovery, Payment review and taking somebody off the traveller app.

   The extras (keyed hashes, the check of a sheet) are live before this, and their rebuild of the
   hashes is finished. This only counts:

   ```bash
   bunx convex run --prod crm/personalHashRebuild:dryRun '{"secret":"<MIGRATION_SECRET>"}'
   ```

   Good: every number under `wouldChange` is 0. "The version before" in the table means that version.
2. Look once more whether the way back takes all this version writes, with the branch itself and not the list
   kept of it. `<folder>` is a checkout of the way back with its packages installed.

   ```bash
   WAY_BACK=<folder> bun test config/release/opsCheckRealWayBack.test.ts
   ```

   Good: 4 pass, 0 skipped. Otherwise stop: Convex would refuse the way back, or a press from before it could take
   away what somebody chose on it.

   Then look whether live knows that it is live. This prints names and no value:

   ```bash
   bunx convex env list --prod | cut -d= -f1
   ```

   Good: `VERCEL_ENV`, `OPERATIONAL_CONTROL_TARGET_ID` and `OPERATIONAL_CONTROL_SOURCE_REVISION` are there, and
   `CONVEX_SITE_URL` is not. Without one of the three, live deletes nothing in Drive that has no mark, and
   Disconnect is refused. With `CONVEX_SITE_URL` set by hand, live would not know its own passports: stop.
   (`env get CONVEX_SITE_URL` is no test, it always prints the built-in address.) Then merge.

   The deploy itself changes no row, but the next person can. The first one who opens Operations, and the
   first guest saved on a trip, start the count of that trip. It marks guests whose passport was typed
   without a picture (`passportPictureMissing`) and turns a blank `passportCheckStatus` into "pending". From
   then on Convex refuses the version before, and only the way back branch is left. So decide before the
   merge, not after it.
3. Right away, before anybody opens Operations if possible, count the people with a blank
   `passportCheckStatus`. This only reads:

   ```bash
   bunx convex run --prod crm/tripCounts:countBlankPassportChecks '{}'
   ```

   Any number is good; write it down. `withDetails` and `withOnlyADate` are the people the recount sets to
   "pending". A trip somebody has opened already is done and counts as 0. With `"isDone": false`, run it again
   with `'{"cursor":"<the returned cursor>"}'` and add the numbers.

   Then recount. It reads every trip, writes the numbers To do needs, and marks travellers whose
   passport was typed without a picture. A blank `passportCheckStatus` becomes "pending". It changes nothing
   else about them and tells nobody.

   ```bash
   bunx convex run --prod crm/tripCounts:rebuildAll '{}'
   ```

   It answers after the first trip, so `"checked": 1, "isDone": false` is good: it goes on by itself, trip by
   trip. It is finished when the Convex log says `[trip-counts] rebuild finished`. A trip named under `tooLarge`
   there is counted in pages beside it and logs its own end.

   Then check one large trip. Good: `"matches": true`. With `false`, wait until the recount is finished and ask again.

   ```bash
   bunx convex run --prod crm/tripCounts:checkTrip '{"jobCardId":"<id>"}'
   ```

   Count the people who have the name of a hotel where a room stands. This only reads:

   ```bash
   bunx convex run --prod crm/hotelTexts:countHotelTexts '{}'
   ```

   Any number is good. These `people` count as without a room in To do; `peopleWithRoom` have a real one. It reads
   five trips at a time: with `"isDone": false`, run it again with the returned `cursor` and add the numbers.
4. Look at the switches. This only reads.

   ```bash
   bunx convex run --prod crm/settings:inspectOperationalControlCatalog '{"at":<now in ms>}'
   ```

   Good: `missing` names exactly two, `files.trip_passports` and `operations.automatic_rooms`, both
   `"onAfter": false`. The order does not matter. If it names another one, stop: `main`'s own step has not run. If
   one of the two is not named, stop too: it has a row already. `rows` proves nothing. Live has one row more than
   the list of switches, left from an older version, so expect 52 there, and write the number down for step 5.
5. Add the two. Both stay off. It refuses, and changes nothing, when another switch is missing, when one of
   the two is there already, or when the daily nudges are not switched off by one row without an end.

   ```bash
   bunx convex run --prod crm/settings:migrateOperationalControlCatalog '{"addKeys":["files.trip_passports","operations.automatic_rooms"],"keepDisabled":["jobs.run_workflow_nudges"],"commandId":"<new id>","expectedTargetDeployment":"<target id>","expectedTargetEnvironment":"production","expectedTargetRevision":"<source revision>","reason":"Operations release"}'
   ```

   Good: `initializedControlKeys` names the two, and `"replayed": false`. Then run the command of step 4 again.
   Good: `"missing": []`, and `rows` is two more than before.

6. Count the folders, then ask for them. The first changes nothing. The second writes one row for each trip
   that has not ended; Drive gets its folders after step 8. `"wanted"` has to be the same in both.

   ```bash
   bunx convex run --prod crm/tripPassportFolders:backfill '{"dryRun":true,"secret":"<MIGRATION_SECRET>"}'
   bunx convex run --prod crm/tripPassportFolders:backfill '{"dryRun":false,"secret":"<MIGRATION_SECRET>"}'
   ```

7. **Passport scan retention**, which is off on live, has to be on before Trip passports can be. Read first
   what it would delete. This changes nothing:

   ```bash
   bunx convex run --prod crm/retention/reports:summarize '{"job":"purge_passport_scans","secret":"<MIGRATION_SECRET>"}'
   ```

   `deleted` is the number of saved passports of trips that ended more than 90 days ago. With
   `"isDone": false`, run it again with the returned `continueCursor` and the same `asOf`, and add the counts.
   - Switching it on deletes nothing at that moment. The next night at 00:45 India time it deletes them for
     good, and from then on every night the ones that have become due.
   - What goes, for each: the picture and everything saved of the passport, also one that was only typed
     or came from a sheet. The person stays on the trip, and still says that a passport was received.
   - What stays: trips without dates, trips that ended less than 90 days ago, and for 14 days any trip whose
     end somebody has just made earlier (`kept_dates_new`). For 14 days also any passport or picture that has
     just arrived, and the passport of anybody whom staff have just changed, moved to another group or checked
     (`kept_passport_new`). So a wrong year, a wrong group or a wrong correction can be put right first. Changing
     somebody again starts the 14 days again.
   - Somebody in no Travel Batch goes by the last batch of the Job Card.
   - Files in Drive folders that staff shared for the old scan are not touched.
   - It cannot be undone, except from the backup of step 1. So look at the number with the owner first.
8. In **Settings, Live controls**, an Admin switches on **Trip passports**. Passport scan retention and
   Google Drive cleanup have to be on first, and a Google account connected. The folders appear in Drive
   within 15 minutes.

   What the CRM cannot delete in Drive stands in **Settings, Integrations** from then on, and nowhere is such a
   file forgotten without a word. Three kinds:
   - A file somebody else put into a trip's folder. Google lets only them delete it. Ask them, then press
     "I've deleted these in Drive".
   - A file in a Google account that is no longer connected. Connect it again, or delete it there by hand.
   - A file another server made, with its address. On live that can only be an address live had before: delete
     it by hand. On any other server the line says to leave it in Drive, without a link and without the button.
9. An Admin switches on **Automatic rooms**. A trip that has people already waits for its button; nobody is
   put in a room by this step.

To go back after step 3 or later, switch both off and deploy the way back branch,
`work/citius-feat1/build-visa-ops-way-back`. To go forward again, deploy this version and do step 3 again, then 8
and 9.

Rehearsed with 608 made-up people on a local Convex, with these commands in this order: the deploy took 14
seconds, the commands of steps 3 to 7 together 7 seconds, and the deploy of the way back 13. Live takes longer,
because the site is built there too and it has more trips.

**Passports that wait for staff.** Deleting a guest deletes only the passport that is on them. One that waits,
because its number or name did not fit, stays on the trip for staff to decide. The way back does not know such
passports: it does not show them, and neither deleting a guest there nor its nightly jobs delete them or their
file in Drive. They stay encrypted and are in the list again after going forward. So do not stay on the way back
for long; to be rid of them, go forward and delete them there.

## Rollback

For the redesigned Staff Workspace and for Operations, follow their own steps above instead of step 3 below.

1. Stop further promotion and record the failing frontend and Convex deployment identifiers.
2. Roll the frontend back to the previous known-good Vercel deployment. Do not redeploy its commit:
   that build deploys the old Convex code too.
3. Go back with the site only: in Vercel, roll back to the deployment that was live before this
   release, and leave Convex as it is. Do not deploy old Convex code: its schema refuses rows the new
   version has written, such as concierge answers and imported guests. If Convex itself is at fault,
   wait for a developer. Redeploying code does not undo data migrations.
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
