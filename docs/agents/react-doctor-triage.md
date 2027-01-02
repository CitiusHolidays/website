# React Doctor triage record

This repository pins React Doctor `0.9.23`; the 2026-08-20 review below was made with `0.9.11`.
That repository-wide review began from an
ignore-free scan of 1,394 files: 614 diagnostics (20 errors and 594 warnings) across 210 files. The
previous configuration displayed five warnings in four files and suppressed 609 diagnostics.

The reviewed configured scan now reports 100/100 with no diagnostics:

```sh
bun run doctor -- --verbose
```

This is local static-analysis evidence, not browser, Preview, or Production proof.

## Findings removed from ignores and fixed

- 395 manual-memoization diagnostics were removed by unwrapping obsolete `useMemo` and
  `useCallback` calls after TypeScript and focused tests proved the compiler-safe mechanical
  recipe. The former repository-wide manual-memoization override is gone.
- Sequential collection passes, linear lookups, URL parsing, length guards, fetch-status checks,
  loading cleanup, reducer state, accessible labels, object URL lifecycles, and unused source were
  corrected at their call sites.
- Render-time ref writes, impure state updater side effects, stale effect dependencies, and
  set-state synchronization were refactored rather than suppressed.
- Oversized Portal/document/import components were split into focused hooks, stores, renderers,
  and view sections. Fast Refresh component-only modules were separated where the finding was
  real.
- Unused files and exports were removed only after callers, dynamic registration, framework
  discovery, scripts, and tests were checked. A second ignore-free scan caught seven auth helper
  exports that the first pass had treated too generously; source search proved they had no caller,
  so they were deleted and their exception was removed.

## Narrow reviewed exceptions

`doctor.config.json` contains no directory wildcard, category-wide exemption, or empty override.
The final ignore-free scan reports 122 retained diagnostics: 48 ordered loop awaits, 32 ordered
await sequences, 19 dynamically loaded tool files, and 23 individual framework or analyzer
limitations. Every override names the exact file and rule whose behavior was inspected:

| Scope | Rule | Evidence |
|---|---|---|
| `PortalEntry.tsx` | `click-events-have-key-events` | The wrapper is not a control. It hears that React answered a click inside it, and Enter or Space on a button arrives as that same click. `earlyPress.mounted.test.tsx` covers the keyboard. |
| Listed Convex migrations, projections, paginated transactions, and integration tests | `async-await-in-loop`, `server-sequential-independent-await` | Iterations carry cursors, revisions, transaction ordering, deterministic test state, or bounded external pacing. Reordering changes behavior. |
| Random-case leave and order-status integration tests (`convex/crm/leaveRandom.convex.integration.ts`, `convex/crm/orderStatusRandom.convex.integration.ts`) | `server-sequential-independent-await` | Fixtures and steps run in a fixed order so each mutation sees the state the previous one wrote and the deterministic case trace stays reproducible. |
| Customer payment integration test (`src/lib/paymentLinks/customerGateway.convex.integration.ts`) | `server-sequential-independent-await` | Each invoice is read after the payment request before it has ended, because what that request left behind is what the test checks. Reading both at once would read the state from before. |
| Operations tests (`operationsWeek`, `rooms`, `tripSteps` and `tripStepsScale` in `convex/crm/*.convex.integration.ts`) | `server-sequential-independent-await` | They play a day in order: people are added one after another because the order they were added in decides who shares a room, and each step reads what the one before wrote. The scale test reads what a query used after that query ran. |
| Deterministic random case runner (`test-helpers/randomCases.ts`) | `async-await-in-loop` | Cases run one at a time so the first broken seed stops the run with its numbered steps; the loop is already annotated `noAwaitInLoops` for that reason. |
| Screen records of the staff flows (`src/flows/everyList.flow.tsx`, `everyRecord.flow.tsx`, `formChoices.ts`) | `async-await-in-loop` | One browser window is worked by hand: each tab, record or choice is pressed on the screen that the one before left. Side by side they would press on each other's page. The loops are annotated `noAwaitInLoops` for that reason. |
| Screen record of every Operations panel (`src/flows/everyPanel.flow.tsx`) | `async-await-in-loop` | Each page or panel is opened in the same window, read and closed before the next. Side by side, two panels would share one address and each would be read as the other. |
| The clock of the staff flows and two screen records that press through a page (`src/flows/pageClock.ts`, `everyOpening.flow.tsx`, `everyFormForRole.flow.tsx`) | `async-await-in-loop` | The page has one clock: the next timer is only known once the one before has run, and a turn is only needed when the last one moved something. Each press waits until the page is still, because it opens what holds the next button. The loops are annotated `noAwaitInLoops`. |
| Filling in a staff form (`src/flows/staffForm.ts`) | `async-await-in-loop` | One press opens the panel that holds the next button, and one choice can bring the next list, so neither is there to press at once. |
| Fault harness and planted faults (`test-helpers/faultHarness.ts`, `config/mutation/run.ts`) | `async-await-in-loop` | One broken step, one order of messages or one planted fault at a time, each in its own world: the order is what is tried, and the first that breaks stops the run. The planted faults already use every spare core, one lane each. Both loops are annotated `noAwaitInLoops`. |
| `config/release/migration-rehearsal.ts` | `path-traversal-risk` | The CLI validates the requested migration against its checked-in registry before constructing the local path. |
| `convex/crm/e2eSeedActions.ts` | `async-parallel` | Seed registration is deliberately ordered so later fixtures can reference earlier durable IDs. |
| Portal action/route lifecycle modules | `only-export-components` | The co-located exports are React component wrappers or route lifecycle models consumed together; the analyzer cannot identify the wrapper contract. |
| Three reviewed transition boundaries | `motion-animate-presence-must-outlive-child` | The parent boundary intentionally owns error, modal, or image replacement transitions and remains mounted for exit completion. |
| Document preview host | fetch/effect post-await findings | The request is event-driven, uses `AbortController` plus a disposed guard, revokes resources, and keeps status parsing and cleanup in one lifecycle. |
| Spreadsheet shell and Chatbot messages | prop-adjust/set-state findings | State represents an explicit exit-animation snapshot or screen-reader announcement, not renderable derived state. |
| Passenger export | object URL finding | Every created download URL is revoked in the same action lifecycle. |
| AI grounding benchmark | set/map lookup finding | The flagged expression is substring matching, not repeated membership lookup. |
| Office check-in IP parsing | `js-length-check-first` | `parseIp` tests a 12-byte IPv4-mapped prefix against a 16-byte IPv6 address. Requiring equal lengths would stop mapped clients matching IPv4 office ranges; the IPv4-mapped cases in `officeCheckInVerification.test.ts` pin the prefix behavior. |
| Tracked Convex subscriptions | crypto and compiler TODO findings | SHA-256 is a non-security dedupe fingerprint; the compiler limitation is a dynamic hook-spread registry with focused lifecycle tests. |
| Better Auth delivery correlation | `url-prefilled-privileged-action` | The URL carries only a random opaque correlation. Staff-setup routing requires a matching server-written, expiring intent bound to the recipient digest and purpose; crafted URL values fall back to the ordinary verification/reset control in regression tests. |
| Exact vendored Oxlint anti-slop source files | `unused-file` | Oxlint loads the plugin entrypoint and its rule modules through `oxlint.config.ts`; `bun run lint:anti-slop` is the executable contract. |
| `package.json` | `unused-dependency` | `brace-expansion` and `undici` are deliberate patched transitive security floors protected by ADR 0010 and the package contract test. |
| Sheets and people not travelling (`src/lib/portal/passengerExportTravelling.convex.integration.ts`) | `server-sequential-independent-await` | The sheet is made after the people in it were saved; made at the same time it would be empty. |
| Room changes in parts and their undo (`convex/crm/roomFillStart.convex.integration.ts`, `src/lib/portal/roomsLargeRandom.convex.integration.ts`) | `server-sequential-independent-await` | Each look at the rooms is the check of the press, the undo or the move before it. Asked together, it would read the rooms from before. |
| Passport Name Scan batch worker, apply mutation, and integration test (`passportNameScanActions.ts`, `passportNameScans.ts`, `passportNameScan.convex.integration.ts`) | `async-await-in-loop`, `server-sequential-independent-await` | `processBatch` reads Drive files one at a time so a `drive_rate_limited` answer stops the batch's pacing before more files are sent to Google OCR. `applyNames` writes rows in order because two rows may name the same traveller, and each row's re-check must see the previous row's write. The integration test's awaits build fixtures and run scans whose later steps read the earlier state. The folder listing upsert, retention page deletes, expired OAuth-state sweep, connection status load, and upload-start/byte read were fixed in code instead. |
| Office staff assignment dialog | `async-await-in-loop` | Each person is saved in turn so every row shows its own outcome and one failure does not stop the rest. |
| Transactional email template (`convex/lib/transactionalEmail.tsx`) | `only-export-components` | Rendered to HTML inside Convex; it is never loaded by the browser, so Fast Refresh does not apply. |
| Auth layout artwork script | `nextjs-no-native-script`, `rendering-script-defer-async` | The script must choose and preload one hero image before first paint. `next/script` `beforeInteractive` is only allowed in the root layout, and `afterInteractive` would flash a different image. The config path uses `[(]auth[)]` because the matcher treats bare parentheses as a group. |
| Notification inbox times | `no-locale-format-in-render` | Inbox rows come only from client Convex subscriptions (`useQuery`; no server preloading), so no time is rendered during server rendering and no hydration mismatch can occur. |
| Document preview host polling | `effect-needs-cleanup` | The poll timer lives in `pollTimerRef`; the effect cleanup and `close()` both clear it. The analyzer does not follow the ref. |
| Phone number before a payment (`PaymentParts.tsx`) | `no-loading-flag-reset-outside-finally` | `savePhoneNumber` catches every failure itself and answers with words, so the line that resets the flag always runs. A `finally` block would make React Compiler skip the component. |
| Delete session form | `no-loading-flag-reset-outside-finally` | The request is settled with `.then(onFulfilled, onRejected)` before the busy flags reset, so no path skips the reset. A `finally` block would make React Compiler skip the component (`Handle TryStatement with a finalizer`). |
| Customer account erasure (`convex/lib/accountErasure.ts`) | `async-await-in-loop`, `async-parallel`, `server-sequential-independent-await` | The app-table steps run together, then the Better Auth login is erased last, so a too-large refusal never starts the component's writes. Within a login, sessions, accounts, live verifications and the user row are erased in that order through Better Auth component mutations, and logins are erased one at a time. This pass kept that existing order rather than change deletion behaviour; `accountDeletion.convex.integration.ts` and `dataRetention.convex.integration.ts` pin the outcome. |
| Retention page apply (`convex/crm/lib/retentionRun.ts`) | `async-await-in-loop` | Decisions on one page may touch the same rows (guardian links, Job Cards), so they apply in plan order. |
| Stuck email repair (`convex/crm/notificationEmailRepair.ts`) | `async-await-in-loop` | The late emails of one event change the same summary row, so they are dropped one after another. Side by side they would each read the old counts, the fault this module repairs. `notificationEmailRepair.convex.integration.ts` checks the counts. |
| Trip passports (`convex/crm/tripPassport{Actions,Cleanup,Erase,Folders,State}.ts`, `convex/crm/tripPassports.ts`) | `async-await-in-loop` | Files, folders and lanes of one trip move the same count row, so each write follows the last one; side by side they would lose changes. A folder listing is recorded page by page, and only the last page stores that it was seen whole. `tripPassportsRandom.convex.integration.ts` recounts the files after random steps. |
| A change for many people taken back (`convex/crm/putBack.ts`) | `async-await-in-loop` | The people of a trip share its rooms and its saved counts, so they change in turn; side by side they would each read the old counts. `putBack.convex.integration.ts` checks the values, and builds its fixtures in a fixed order. |
| Portal home redirect (`PortalWorkspace.tsx`) | `nextjs-no-client-side-redirect` | The server boundary already redirects a login without Staff Workspace access. The remaining `/portal` to first-allowed-page redirect follows the live `getMyPortalAccess` subscription, so it also fires when permissions change while the page is open; a server `redirect()` cannot see that. |
| Record rows and cards (`SelectableDataTable.tsx`, `ResponsiveDataCards.tsx`) | `click-events-have-key-events`, `no-static-element-interactions` | Each row or card holds a real button that opens the same record by keyboard. The click on the row itself only makes that target larger for a mouse or finger, and skips controls, selected text and modified clicks. A row role or key handler would announce every row as a second control and hide its cells. `SelectableDataTable.records.mounted.test.jsx` covers the button, the row click and what it skips. |
| Auth sign-in redirect (`src/lib/auth-login-pages.js`) | `clickjacking-redirect-risk` | The target is `resolveAuthReturnPath`, which accepts only a same-origin path inside the variant's own area (`auth-return-path.test.js` covers off-site, protocol-relative, backslash and control-character values), or the variant's fixed home. Every route sends `X-Frame-Options: DENY` (`next.config.mjs`). |
| Public error page (`PublicRouteError.js`) | `nextjs-no-a-element` | The full load is meant: it starts the site anew after a failure. `next/link` here is sent twice more with every page, about 6 KB, because the root and global boundaries each bundle their own copy. `PublicRouteError.mounted.test.jsx` keeps it out. |
| Customer app guardian consent at claim (`convex/customerApp.ts`, `claimInvite`) | `async-await-in-loop` | One append-only consent record is written per minor, in the order the guardian listed them, after every minor is checked against the guardian's own minors (now a `Map`). The loop is already annotated `noAwaitInLoops` by its author for that reason. |
| Customer app invite revoke (`convex/customerTripInvites.ts`, `revokeInvite`) | `async-defer-await` | `loadInviteJob` is the Job Card access check, not just a read. Moving the "not pending" early return above it would hand a caller without access to that Job Card a silent success for any invite id instead of a refusal. |
| Cashfree payment link events (`convex/crm/paymentLinkEvents.ts`, `src/lib/cashfree/webhook.ts`) | `async-await-in-loop` | Two links can share an invoice, so each settles on the amount the last one left; and a link's money is recorded before its ending, so an ending never overtakes a payment. `paymentLinks.convex.integration.ts` checks both. |
| Signed-in CRM flow engine (`src/flows/browser/clock.ts`, `company.ts`, `tab.ts`, `testApi.ts`, `worker.ts`) | `async-await-in-loop`, `server-sequential-independent-await` | The loops pass virtual time step by step, wait for one answer, run a spec's hooks and tests in their written order, and close one tab before the next because tabs share the app's modules. The company is filled in the order a new deployment is: its first cron runs, then the seed, then what reads the seed. |
| Signed-in CRM flow engine (`src/flows/browser/testApi.ts`) | `no-dynamic-import-path` | It is a test runner: the path is a spec file that `scripts/run-crm-flows.ts` found in `e2e/specs`. It never ships in the app. |
| Staff flow harness page cleanup (`src/flows/flowPage.tsx`) | `no-flush-sync` | Tier 1 flow pages are headless happy-dom fixtures with no View Transitions or concurrent rendering contract. The synchronous unmount and failed-page cleanup are what guarantee `document.body` is clean before `office.close()` flushes timers; the B5 reuseRoot regression test pins both the failure cleanup and the clean close. |

On 2026-11-06, with React Doctor `0.9.22`, the integration tests for notification email outbox,
notification audience, post-tour feedback and reports, team travel and traveler feedback were added
to the ordered-await test exception for the same reason as the existing integration tests.
Later the same day, also with `0.9.22`, the integration tests for account deletion, booking customer
emails, the app pilot, connect field access, data retention, external tour manager access, tour
manager job visibility, the tour manager legacy names migration, traveller guardian consent and
traveller guardians were added to the same exception: each builds fixtures in a fixed order so ids,
creation times and assertions stay deterministic.
On 2026-11-07, with `0.9.22`, the field passport preview integration test (from main) joined the
same exception: each case freezes the clock, seeds a traveller, stores a scan into that record and
only then reads it back, so the awaits depend on each other.
Also on 2026-11-07, the customer app integration test (from main, PR #315) joined it: its seed
builds Job Card batches in a fixed order, and the claim test claims an invite and then claims it
again to prove the second claim is a no-op, so each await depends on the one before.
On 2026-12-26, with `0.9.23`, the payment link integration test joined it: it switches links off and
then tries to make one, so the refusal depends on the write before it.
On 2026-12-27, with React Doctor `0.9.23`, the passenger export download and staff office steps
integration tests joined the same exception: each seeds staff, proposals, orders and export state
in a fixed order before asserting on the resulting rows, so the awaits stay ordered.
On 2026-12-31, with React Doctor `0.9.23`, the start screen of the sacred places passport joined the
client-side redirect exception: whether someone has started is only known in their browser, so the
server cannot send them to their passport.

On 2026-12-31, with `0.9.23`, the two trip passport integration tests joined it: each makes Job Cards,
drops files and runs the workers in a fixed order, and what it reads depends on the step before.

Also on 2026-12-31, with `0.9.23`, the Operations screens added three files. `operations/inTurn.ts` is
the one place there that awaits in a loop: the people of a trip share its rooms and saved counts, so
their changes go one after the other. `operations/OldOperationsAddress.tsx` and
`operations/OperationsPages.tsx` joined the client-side redirect exception: where they lead depends on a
live read of the record an old address names, and on the view this browser remembers. The server knows
neither, so `redirect()` or `next.config` cannot answer it.

Each exception is a claim to re-check when the scoped code changes. New suppressions require the
same source inspection and a focused behavior test; React Doctor output alone is a hypothesis, not
proof that a diagnostic is true or false.

## Reproduction

Run the configured scan first. To audit the exceptions, copy the checkout to a disposable worktree
or temporarily remove `doctor.config.json`, then run the same pinned command. Never weaken the
shared config merely to make a local score pass.
