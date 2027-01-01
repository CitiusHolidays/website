# Fault harness

Work that crosses to an outside service, or runs in steps, can break at every crossing. Reviewers used
to write a probe for each step by hand. `test-helpers/faultHarness.ts` breaks every step by itself.

| Helper | What it does |
| --- | --- |
| `underEveryFault` | Runs the work, finds its steps, then breaks each one: it fails before it does anything, it does its work and the answer is lost, it is delivered twice. Then the work runs again and your check says nothing is lost, doubled or stuck. |
| `inEveryOrder` | Sends the messages of a service in every order, the first one twice. The end must be the same. At most 5 messages. |
| `finalRefusalsAreFinal` | A refusal that is called final is never tried again. It fails when something staff can change would have let the same request through. |
| `letActionsCross`, `crossEveryStep` in `actionCrossings.ts` | Find the steps of a Convex action, and every `fetch` in it. |

## What it covers

| Work | Test |
| --- | --- |
| Payment links that staff make, check and cancel, and Cashfree's notices | `src/lib/paymentLinks/gatewayFaults.convex.integration.ts` |
| A customer paying their own invoice | `src/lib/paymentLinks/customerPaymentFaults.convex.integration.ts` |
| Messages to a guest's phone | `convex/phoneMessageFaults.convex.integration.ts` |
| Guest imports, passport scans from Drive, staff sign-in | `convex/crm/stepFaults.convex.integration.ts` |

Deleting staff and the buttons on Recovery are one transaction each, so they have no step to break.

Still to connect, each with a pretend service that exists already and a test of about 100 lines: staff
emails (`notificationEmails.dispatchNotificationEmail`), the email after an account is deleted
(`accountDeletionEmail.sendConfirmation`), app sign-in links (`customerAppSignInDelivery`), and keeping
or removing a phone at the message service (`customerPhoneContactActions.sync` and `remove`).

A failure names the step and how to repeat it: `FAULT="3 after" bunx vitest run --config
vitest.convex.config.mts <file>` runs only that fault.

## Connect a payment

The outside call goes in through a parameter, so each call is one crossing. Keep a pretend service that
remembers what it made, and check both sides.

```ts
await underEveryFault({
  start: office,
  work: async (world, cross) => {
    await handleCreateOrder(request(), {
      callCashfree: (config, input) =>
        cross(`Cashfree ${input.path}`, () => world.cashfree.answer(input)),
      send: (ref, args) => cross("save", () => world.actor.mutation(ref, args)),
    });
  },
  // Right after the break: money the customer may have paid is known here.
  checkBroken: async (world) => expect(await world.unknownOrders()).toEqual([]),
  // After staff pressed again: one order there, one here, and it is not stuck.
  check: async (world) => {
    expect(world.cashfree.orders).toHaveLength(1);
    expect((await world.rows()).map(({ status }) => status)).toEqual(["open"]);
  },
});
```

## Connect a message

A message leaves from a Convex action with `fetch`, so nothing in the action changes.

```ts
letActionsCross(modules); // once, at the top of the file

await underEveryFault({
  start: async () => {
    const sent = pretendSender(); // answers `fetch`, and keeps each message by its idempotency key
    vi.stubGlobal("fetch", sent.fetch);
    return { sent, ...(await queueOneMessage()) };
  },
  work: ({ t }, cross) =>
    crossEveryStep(cross, async () => {
      await t.action(internal.messages.deliver, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }),
  // The time a claimed message stays with the try that broke.
  later: () => vi.setSystemTime(Date.now() + CLAIM_MS),
  check: async ({ rows, sent }) => {
    expect(sent.delivered).toHaveLength(1);
    expect((await rows()).map(({ status }) => status)).toEqual(["sent"]);
  },
});
```

Delivery reports come in any order: give them to `inEveryOrder`. Give each refusal of the service to
`finalRefusalsAreFinal`, with what staff can do about it (correct the number, switch messages on).

## Write a good check

- Look at both sides: what the service holds, and what is saved here.
- Say what staff see in the end. "failed" is fine when they are told what to do.
- Count the steps it found (`expect(steps.length).toBeGreaterThan(…)`), so an early exit is noticed.
