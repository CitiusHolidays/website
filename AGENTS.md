# Citius Holidays website

Before changing behavior, read `CONTEXT-MAP.md` and only the matching rows of
`docs/agents/task-routing.md`. They point to the owning doc for each area.

## Boundaries

- The Staff Workspace and Customer Account stay separate in look, behavior and
  authorization. Sharing code between them does not mean merging them.
- GitHub Issues hold tickets and specs. `.scratch/` holds local evidence. Do not
  start a second plan system.
- Keep unrelated working-tree changes.
- If docs and code policy disagree, report it and fix the owning source with
  tests. Never pick the broader permission, mutation or migration on your own.

## Ask or act

- Do reversible work without asking, then show the result: branch edits, local
  builds, tests, a pull request. If running something answers a question, run it.
- Stop before anything that touches Production (data, users, migrations,
  deploys), secrets, anything published outside the repository, and merging (a
  merge to `main` deploys to Production). Know the exact target first.
- Save questions for those and for product or taste calls. Ask one at a time,
  with a recommendation. An approval covers that whole piece of work, including
  subagents (quote it to them), unless the work turns out different.

## Checks

- Serve the latest code on the local dev server at `:3000`, verify there, and
  say which URL you checked. Do not use Vercel previews, which cannot sign in to
  the portal.
- `bun run` commands: `typecheck`, `convex:typecheck`, `lint` then
  `lint:ratchet`, `test`, `deadcode` then `deadcode:ratchet`, and `verify:local`
  for the full local pass.
- Before calling a change done, `bun run doctor -- --verbose` must report
  100/100, including after merging `main`. Fix real findings in the same change.
  Record proven false positives in `docs/agents/react-doctor-triage.md`.
- A fixed bug ships with the check that would have caught it (a test, a lint rule or a step in
  the `verify-citius` skill), and the fix says which.
- Before any push: `bun run quality:target-neutral`, in full.
- Report local checks, pushes, deploys, migrations and live proof separately.
  `docs/VERIFICATION.md` says what each command proves.
- A pull request that changes what somebody sees shows it: before and after
  pictures at 1440 and 390, a GIF for anything that moves. Made-up people only,
  the repository is public. Keep the files on the `pr-media` branch, not in the
  product.

## Design

`DESIGN.md` owns UI rules. These decisions are settled, and changing one needs
the owner's OK, even for performance or during a redesign:

- Header: liquid glass, lit top rim off, with the lighter version on touch
  devices.
- Logo backing matches the header's hover color, never a white box.
- The footer keeps its texture.
- Each page has its own signature treatment. The engraving hero, its banner
  cards and the forced dark top stay on Contact. MICE uses board option C and
  Services option G.
- Home uses the video hero. The concierge panel follows AI chat UI references.

For a redesign, a new page, or after one rejection, show a numbered board of
similar surfaces from the owner's bookmarks and wait for picks before building.
Shown work is awaiting the owner's pick, not approved.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
