# Planted faults

A green test says little if it would also be green with the code broken. `bun run test:faults` breaks
the lines you changed, one small fault at a time (a check that never holds, `<` for `<=`, a refusal or
a call left out), and says which faults no test noticed.

```
bun run test:faults                      # what you changed since origin/main, 2.5 minutes at most
bun run test:faults -- --since HEAD      # only what you have not committed
bun run test:faults -- --seconds 600     # a large change
bun run test:faults -- --fault 12        # one fault again, and the test that caught it
```

It changes no file: the faults live in the memory of the test runs.

## Reading the answer

- **Unnoticed.** The nearby tests ran the line and stayed green. Usually a check is missing. Add one that
  fails with the fault: run `--fault <number>` again and see "caught".
- **On lines no nearby test runs.** Nothing near tries that line.
- **Not tried.** Time ran out. Money, access, deletion and consent go first.

It reports and never blocks. Some faults change nothing anybody can see (`<` for `<=` where the two are
never equal), and it tries the nearest test files, up to 60 of each kind when time allows, not all of
them, so a far test may still catch one. Say in the pull request why a fault in money, access, deletion or consent
code was left.

## How it works

`config/mutation/plantFaults.ts` plants every fault in the source at once, each behind a number.
`nearbyTests.ts` picks the tests: those the change itself touched, then the nearest by imports and by
the server functions they call. A first run finds which test meets which fault; then each fault is
switched on for the tests that meet it. Convex tests run in one warm Vitest per lane
(`convexWorker.mts`). StrykerJS was tried first: its first run alone took over 4 minutes here, because
every Convex test loads every module.
