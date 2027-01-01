# When a change needs a second reader

A second reader is a person or an agent who did not build the change. Run `bun run review:needed` in
your branch when the work is done, and do what it says. If it cannot run, get one. The owner
approves every merge.

## Always needs one

One file of these kinds is enough, even for a comment. The command knows them by file name and by
changed words, and names them so, worst first. Each row shows one example of many.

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

So does any other change to code, shown words or class names, any change to a test that was already
there, and any file that is moved or deleted, documents too.

## Goes without

A change goes without when all of it is new or edited documents, added tests, or changes to comments or
code formatting only. Documents are the pages under `docs/`, except those named after a kind above and
`docs/agents/`. An added test goes without whatever it is about, unless it uses `skip` or `only`,
mocks a module, or changes a setting such as `process.env` and does not put it back.

## What the reader gets, and looks at first

Base and head commit, what should and must not change, the answer of `review:needed`, and the result
of `bun run quality:target-neutral` on that head. Ask for what is missing before reading.
1. The files under "Read first" in the answer, from the top. Who could be harmed, and how?
2. The two warning lines at its end. Ask the builder for the reason behind everything they name.
3. What must not change. Look for it in the diff. When code changed, try one case by hand.

## Blocking, and three rounds at most

Blocking: you can name a person, what they do and the wrong result; or the change makes a check fail;
or it mends a fault without a test that would have caught it. All else is a note and holds nothing up.
A round is one reading and one set of answers. After the first, read only the blocking points and what
their fixes touched. If something still blocks after the third, the change waits for the owner, who
gets each open point in one sentence.

## Three warning signs

- **Checks switched off or lists raised**, for no good reason. `review:needed` prints where.
- **Old tests changed with the code they guard**, for no good reason. It prints this too.
- **A fault found on the live site that a check should have seen.** Nothing prints this one.

The second reader judges the reason, and writes the sign by hand as a line in
`docs/agents/warning-log.md`. For the next ten merges every change then gets a second reader.
