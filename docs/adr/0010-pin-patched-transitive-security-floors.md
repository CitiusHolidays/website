# ADR 0010: Pin patched transitive security floors

## Status

Accepted on 2026-08-05.

## Context

The root application used `next-sanity` only for Sanity client creation, GROQ
query tagging, and Portable Text rendering. Its required `sanity` peer pulled
the full Studio and CLI toolchain into the production dependency graph. That
graph carried critical and high advisories unrelated to the deployed reader.

After replacing the umbrella package with `@sanity/client` and
`@portabletext/react`, two high-advisory families remained across multiple
major versions. The static GROQ queries remain plain strings, avoiding the
standalone `groq` package's Node 22.12 runtime floor. Bun 1.3.14 retained vulnerable nested lock entries
even when patched versions satisfied the consumers' declared ranges. A single
global override was unsafe because old and current `brace-expansion` consumers
use different export shapes, and the graph legitimately contains Undici 7 and
8.

## Decision

- Pin `brace-expansion@1.1.22` and `undici@7.30.5` as explicit security floors
  in the root manifest.
- Keep the compatible patched lock resolutions for every installed major:
  `brace-expansion` 1.1.22, 2.1.7, and 5.0.12; Undici 7.30.5 and 8.14.1.
- Override `cross-spawn@7.1.2`, `domutils@4.1.2`, `parse5@8.1.1` and
  `unzipper@0.12.5`, which reach the graph only through other packages.
- Patch `unzipper@0.12.5` (`patches/`): its S3 reader requires
  `@aws-sdk/client-s3` without declaring it, which stops `next build` and the
  Convex bundle. The patched reader throws; nothing here uses it.
- Patch `convex-test@0.0.76` (`patches/`), a test tool only: its database read a
  whole table for every index lookup, so the test of a trip with 2,000 people
  took about 110 of its 120 seconds. The patch finds the documents with a string
  in one field directly, and still checks the range on each. It holds for
  that version alone: at another one Bun warns, leaves the patch out, and tests
  give the same answers, only slower. It goes once `convex-test` does this itself. `convex/fakeDatabaseIndex.convex.integration.ts`
  compares its answers with the whole table.
- Verify reproducibility with `bun install --frozen-lockfile` and enforce the
  result with `bun audit --audit-level=high`.
- Keep the separate `citius-blog` Sanity Studio independent; this decision
  applies only to the root Next.js application.

## Consequences

The production application no longer installs the Sanity Studio/CLI through a
reader-only dependency, and high or critical advisories fail the release gate.
ExcelJS's streaming reader (`stream.xlsx.WorkbookReader`) does not work with
`unzipper` 0.12. Nothing here uses it: workbooks are loaded whole
(`workbook.xlsx.load`) and only written as a stream. Replace the override
before anyone starts to use that reader.

When Bun can refresh compatible nested versions reliably, the direct security
floors may be removed only after a frozen install and audit remain clean.
