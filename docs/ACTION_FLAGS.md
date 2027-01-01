# Actions on a record

What a screen offers and what the server takes are two pieces of code. One test tries every action, for
every role, on every state of a query, Job Card, leave request, invoice and approval request, and says
where the two differ.

`bun run test -- src/components/portal/actionParity/actionParity.convex.integration.ts` makes one person
for every role, gives each every way to hold a record in every state, asks the screen's own code what it
offers, and tries every save for real. Each save is undone. It fails when

- an action is **offered, but refused**
- an action is **allowed, but hidden**
- a **flag is wrong**: a row's own answer, such as `canEdit`, says something else than the save does
- a save is **open to who cannot see** the record
- a screen offers an action it does not know
- the server's answer changes: `actionParity/answers/<record>.txt` holds who may do what in which state.
  When it was meant, run the test with `-u`, read the changed lines and commit them.

`actionInventory.test.ts` reads the actions and the saves from the code, so a new one is found even when
no made-up record shows it.

`knownGaps.ts` lists the differences somebody looked at, each with its reason and an exact count. What a
role is shown is the owner's to decide: never add or take away a button to close a gap.

## Add an action

1. Write the rule of the save once, as a gate that throws the refusal: the permission, who sees the
   record, who holds it, its state. Example: `assertMayActOnJobCard` in `convex/crm/jobCardActions.ts`.
2. Call it in the save, before the first write.
3. When the button has to know more than the role, put a flag on the row that asks the same gate:
   `isAllowed(() => gate)`, as `jobCardHolderFlags` does. A list asks for every row, so look nothing up
   there that the screen does not use.
4. A flag can be missing, because a page may be newer than the server: fall back to the role, as
   `jobCardHolderActions` and `leaveOffers` do.
5. Add the action to `actionParity/recordActions.ts`: the save with its smallest change, and its flag if
   it has one.
6. If a new state of the record decides it, add that state to `actionParity/world.fixture.ts`.
