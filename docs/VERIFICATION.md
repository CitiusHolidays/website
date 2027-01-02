# Verification authority

This reference names what each repository command proves. `package.json` owns
the executable script definitions; this page owns the evidence vocabulary.

| Evidence state | Command or action | What it proves | What it does not prove |
| --- | --- | --- | --- |
| Focused unit/contract evidence | `bun run test -- <path...>` | The named test seams pass under the repository's isolated Bun configuration. | The full suite, browser behavior, deployment, or production state. |
| Full unit/contract evidence | `bun run test` | All discovered isolated Bun tests and schema-backed Convex integration tests pass; Playwright specs remain excluded. | Authenticated interaction, a build, or a deployed target. |
| In-memory flow evidence (Tier 1) | `bun run test:flows` (or `bunx vitest run --config vitest.flows.config.mts`) | The named Staff flows work from the real screens through the real Convex functions on an in-memory database across warm `happy-dom` workers. | Layout, sign-in, the network, a browser, or a deployed target. |
| Visual loopback flow evidence (Tier 2) | `bun run test:flows -- --browser` | The same Staff flows render with real layout and PNG screenshots in `blood-browser` against the in-memory `convex-test` loopback bridge. | Real sign-in, live Convex transport, Chromium/WebKit browser parity, or a deployed target. |
| Signed-in CRM flow evidence | `bun run test:crm-flows` | Every role's pages, buttons, forms, records, tabs, search commands, notices, saves and handoffs work on the real screens and the real Convex functions in memory, and in a real layout engine nothing covers a control or runs past the window's edge. | Real sign-in, the network, Convex storage, the page as the server draws it, the production build, or a deployed target. |
| Signed-in browser evidence | `bun run test:e2e:signed-in` | On a throwaway backend and a production build: every page and tab opens as every role that has it, as the server drew it, sign-in for every role and sign-out, a live connection, file uploads and downloads, early presses, a customer's own page, and the performance budgets. | The flows above, a hosted target, or production configuration. |
| Fast local quality evidence | `bun run check` | Raw lint, the lint ratchet, the full isolated Bun coverage suite, the schema-backed Convex integration suite, and reviewed high-risk coverage floors pass. | Type generation, Studio, asset/performance budgets, deployment, or browser proof. |
| Local release evidence | `bun run verify:local` | The required target-neutral quality gate passes for the current working tree/revision: zero-warning lint, application and Convex typechecks, all target-neutral tests, and coverage. | Diff, asset, configuration, audit, Studio-build, performance, deployment, or authenticated-production evidence. |
| Hosted credential-free evidence | GitHub `Hosted Quality` for the exact revision | The same pinned-Bun required quality command ran from a clean clone: zero-warning lint, both typechecks, all target-neutral tests, and coverage. Beside it, `Production build` ran `bun run prerender:check`: `next build` with public values only, so every route compiles and prerenders under Cache Components. `Signed-in CRM` ran both signed-in checks above, `Layout of every public page` ran `bun run test:layout`, and the run holds pictures of the screens. | Diff, assets, configuration, dependency audits, a Studio build, performance measurement, target-aware codegen, a build against real Production values, deployment, migration, or authenticated proof against a hosted target. |
| CI-gated Vercel deployment evidence | `Vercel Deploy After Hosted Quality` for the exact successful Hosted Quality run | The exact green SHA was built and deployed prebuilt to the named activated GitHub/Vercel environment. | Browser behavior, migration correctness, Production authority for a Preview run, or external GitHub/Vercel policy configuration. |
| Authenticated interaction evidence | `bun run test:e2e:smoke`, `bun run test:e2e:critical`, or `bun run test:e2e:workflow` | The selected Playwright tag ran against the explicitly configured non-production or authorized target. | Untested roles/actions, deployment health outside the scenario, or production proof. |
| Target-aware generation/build evidence | Identify the target, run environment preflight, then use the reviewed codegen/build command from [release operations](../RELEASE.md). | Generated bindings and the build match the named target and command. | Deployment completion, migration completion, or signed-in workflow behavior. |
| Git publication evidence | Record the commit, remote, branch, ancestry, and successful push. | The named Git ref reached the remote. | Vercel or Convex deployment. |
| Deployment evidence | Record provider deployment IDs, target, commit, and completion state. | The named frontend/backend revision completed deployment to the named environment. | Authenticated role behavior or migration correctness. |
| Public browser proof | Run the public smoke against the named URL and record results. | Public navigation and the selected anonymous checks work at that URL. | Staff or Customer Account behavior. |
| Authenticated production proof | With fresh explicit Production authority, run the smallest safe signed-in role journey and record target, role, commit, and result. | That exact authorized production journey worked. | Other roles, workflows, data migrations, or general production health. |

## Decision tree

1. During implementation, run focused tests for the changed seam.
2. Before review, run `bun run check` and the relevant independent typecheck.
3. Before merge or release, run `bun run verify:local` once on the complete
   candidate change.
4. Stop before codegen, build, migration, deploy, or browser work until the
   exact target and authority are explicit. Follow [RELEASE.md](../RELEASE.md).
5. Report every achieved evidence state separately. A later state never
   retroactively proves an earlier command ran, and a local pass never implies
   publication or deployment.

The tests run in the conditions staff and the live server work in. `bun run test` runs every
Bun test in UTC, the hosted app's clock, and then runs again on India time each file whose result can
depend on the clock, since a date read on the wrong one lands a day early. `config/test/clock-watch.ts`
decides which: it watches every call that tells a program its time zone, and notes a file when the
answer would differ in India. A file that starts another program, or names `TZ`, is always repeated. A new
zone goes into `OTHER_TIME_ZONES` in `config/test/bun-suite.ts`. Set `TZ` to run on one other clock.
The Convex integration tests stay in UTC, as Convex does,
and `config/test/overlapping-database.setup.ts` delays asynchronous Convex runtime
syscalls (reads, writes, scheduling, storage and auth) by one event-loop turn, as
calls answer against the live database. Synchronous runtime syscalls are not
delayed. Calls started together with `Promise.all` then all look before any of them
writes, whichever has less to do first. Two separate saves still run one after the
other, because Convex guarantees that itself.

On a laptop the full check takes a third of the cores at low priority, and a second one waits until the
first ends. `bun run quality:target-neutral -- --full-speed` takes every core; CI always does.

Neither starts more workers than fit in the memory the computer can give, less 3 GB for whoever works on
it. `config/test/run-share.ts` holds what one worker of each kind needs, and every runner asks it for its
number. A check that is short of memory says so in one line and goes on with fewer workers, down to one.
`BUN_TEST_PARALLEL` asks for another number, within that limit and never above the number of cores.

One turn covers every checkout of the same person: the full check, `bun run test`, `test:convex`,
`test:flows`, `test:crm-flows`, `test:layout` and the signed-in run wait for each other. So do the two that
write the kept records anew (`test:backend-records`, `test:screen-records`), since another check would read
them half written. The turn is a file lock in `/tmp` that a check hands to all it starts
(`config/test/turn.ts`), so one that was killed keeps it until its last test process has ended. The waiting
line says how to end one that hangs. Deleting the lock file by hand lets a second check start beside the
first. Up to 40 chosen files, or flows chosen with `--filter`, do not wait. They take one worker while
someone else has the turn, but a full check that starts after them does not see them. `test:map` only reads
files and needs no turn. `next dev`, `next build` and React Doctor started by hand are outside this.

The Bun tests measure coverage while they run, so the coverage gate only judges it. By itself,
`bun run coverage:check` runs the tests once more.

CI splits the Bun tests by `config/test/bun-timings.json`. To renew it, run `bun run test` whole and then
`bun run test:timings`.

`typecheck` and `convex:typecheck` try `bloody-tsc` first, TypeScript 7.1.2 rewritten in Blood, pinned by
its hash. TypeScript itself runs in CI, and here whenever `bloody-tsc` finds an error or cannot run.

`patches/jsdom` answers common CSS selectors directly and leaves the rest to jsdom's own engine;
`config/test/jsdom-selectors.test.ts` compares the two. `patches/convex-test` looks up equal values by
index instead of reading the whole table. After raising either package, renew its patch or drop it: the
tests pass without them, only slower.

Credential-dependent Playwright skips are not passing interaction evidence.
Use the strict mode documented in [E2E testing](E2E_TESTING.md) when a run is
intended to prove a configured role/target rather than list optional coverage.

`bun run verify:local -- --metrics .scratch/dx-metrics/verify.json` retains schema-versioned,
monotonic per-gate durations and the first failed/skipped reason. It contains revision/fingerprint,
outcomes, and durations only—never environment values, command output, CRM data, hardware identity,
or upload behavior. Timings are measurement evidence, not a performance budget.

`bun run verify:local -- --evidence auto` writes a disposable, revision-bound JSON bundle in the
ignored local release-evidence area and prints a summary generated from that same bundle. The local adapter
populates only the `local` scope; Git push, Preview/Production deploys, public/authenticated smokes,
and migrations remain `not_run` until their own command adapters record evidence. Use `-` instead of
`auto` for JSON stdout. Never infer a non-local proof state from this file.

Before review, `bun run release:scope -- --base <sha>` provides read-only range accounting and
target-neutral command suggestions. It does not infer a release base or contact Convex/Vercel.
