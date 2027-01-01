# When a change needs a second reader

A second reader is somebody who did not build the change. Run `bun run review:needed` in your branch
when the work is done. Its answer counts. The owner approves every merge, with or without one.

## Always needs one

One file of these kinds is enough. The names are the ones the command prints, worst first.

| Risk | For example |
| --- | --- |
| money | `convex/crm/invoiceCommands.ts` |
| sign-in and permissions | `convex/auth.ts` |
| deletion and retention | `convex/lib/accountErasure.ts` |
| personal data | `convex/crm/passport.ts` |
| messages to people | `convex/bookingEmails.ts` |
| stored data and migrations | `convex/schema.ts` |
| the checks themselves | `tools/oxlint/citius/allowances.json` |
| imports and files | `src/lib/portal/workbookAdapter.ts` |
| public promises | `src/app/(public)/policies/page.js` |
| the live site's settings | `vercel.json` |
| packages | `package.json` |

Any other change to code, words or class names needs one too, as does a file moved or deleted.

## Goes without

Only a change that is all plain documents, added tests, or changes to comments or layout only. Files
of the kinds above need a reader even for a comment. A new test may be about any of them, but not if
it is switched off, runs alone, replaces a module or leaves a shared setting changed.

## What the reader gets, and looks at first

Base and head commit, what should change, what must not change, and the result of
`bun run quality:target-neutral` on that head. If one is missing, ask for it before reading.

1. The files under "Read first", from the top. Ask of each: who could lose money, see too much, get a
   wrong message or lose data?
2. The two warning lines below it. Ask for the reason behind everything they name.
3. What should not change. Look for it in the diff, and try one case by hand.

## Blocking, and three rounds at most

Blocking means you can name a person, what they do, and the wrong result; or a check that fails; or a
mended fault without a test that would have caught it. Everything else is a note and holds nothing up.

A round is one reading and one set of answers. From the second on, read only the blocking points and
what their fixes touched. If something still blocks after the third, stop and give the owner the open
points, each in one sentence.

## Warning signs: read more again for a while

- **Checks switched off or lists raised.** `review:needed` prints it; rules about speed are left out.
- **Old tests changed with the code they guard.** `review:needed` prints it.
- **A fault found on the live site that a check should have seen.** Write it by hand, as a line in
  `docs/agents/found-on-live.md`, in the change that mends it.

The first two name places to ask about. They become a warning when there is no good reason for one.
The third always is. After a warning, every change gets a second reader for the next ten merges.
