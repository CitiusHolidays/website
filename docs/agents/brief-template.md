# How to brief one job

Copy the block, fill it in, delete what does not apply. Keep it under 40 lines: a worker must read all
of it. Link to a page instead of repeating it. For several tickets at once, start with the
[change-program brief](change-program-brief.md); for a screen, add the [UI change brief](ui-change-brief.md).

```markdown
# <The job in a few words>

## Rules that decide
- Read `AGENTS.md`, then `docs/agents/guards.md`. When a guard stops you, do what its message says.
- Must not change: <what people see, may do, pay or receive, and what was settled before>
- Files of others, leave them: <file or folder, and whose>; they are reached through <whom>
- Stop and ask before: <live site, data, secrets, money, who sees or gets what>

## Goal
<Who it is for and what gets better, in one or two sentences. The owner's own words, if there are any.>

## Start
Base <commit>. Branch <name>. Time <limit>; when it is up, stop and report what stands.

## Done
1. <A result somebody can check, not a step; for a try, how long before you stop>

## Proof
- Go through it as <person> would: <what they do and what they must see>
- Checks: <commands that must pass>
- Every mended fault ships with a check for its kind, seen red first, or one line why not
- `bun run review:needed`, with its answer in your report

## Not this time
- <Nearby things to leave alone, and ideas that were turned down>

## Report
Commit, each Done point with its proof, what was not tried, open questions.
```
