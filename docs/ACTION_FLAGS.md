# Action flags

A button and the save behind it ask the same rule. The server works the rule out and sends the answer
with the row, as a flag such as `canEdit`. A screen never works out for itself what the server allows.

This covers queries, Job Cards, leave, invoices and approval requests.

## The parts

| Part | Where |
| --- | --- |
| The gate: throws the refusal | `convex/crm/<record>Actions.ts`, for example `assertMayDeleteQuery` |
| The save: asks the gate before it writes | the command, for example `convex/crm/queryDeletion.ts` |
| The flag: `isAllowed(() => gate)` | the same `<record>Actions.ts`, returned by the list and the record read |
| The screen: offers the action when the flag is true | the record's model and its row menu |
| The check | `src/components/portal/actionParity/` |

## Add an action

1. Write its gate in `convex/crm/<record>Actions.ts`. Put every condition of the refusal in it: the
   permission, who sees the record, who holds it, and its state.
2. Call the gate in the save, before the first write. Do not repeat a condition in the save.
3. Add the flag beside the gate, and its field to the validator there.
4. Offer the action on the screen by the flag. The screen may hide more (nothing to unshare), never less.
5. Add the action to `actionParity/recordActions.ts`: its flag, and the save with the smallest change.
6. If a new state of the record decides it, add that state to `actionParity/world.fixture.ts`.

## What the check does

`bun run test -- src/components/portal/actionParity/actionParity.convex.integration.ts` makes one
person for every role, gives each of them every way to hold a record in every state, and tries every
save for real. Each save is undone. It fails when

- an action is **offered, but refused**
- an action is **allowed, but hidden**
- a **flag is wrong**: it says something else than the save does
- a save is **open to who cannot see** the record
- a screen offers an action it does not know
- the server's answer changes: `actionParity/answers/<record>.txt` holds who may do what in which state.
  A rule taken out of a gate changes the save and the flag alike, and only this shows it. When it was
  meant, run the test with `-u`, read the changed lines and commit them.

`actionInventory.test.ts` reads the actions and the saves from the code, so a new one is found even
when no made-up record shows it.

`knownGaps.ts` lists the differences somebody looked at, with a reason and a count that may only go
down. Close a gap by connecting the screen to the flag. Never raise a count to make the check pass.
