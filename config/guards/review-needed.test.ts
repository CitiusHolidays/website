import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { type ChangedFile, readDiff, reviewAnswer } from "./review-needed";

/** Every file that decides what is checked, or how strictly. */
const LOCKED =
  /^(?:\.github|\.husky|\.claude\/hooks|tools|config)\/|baseline|ratchet|allowances|budgets|coverage-risk-policy|(?:^|\/)(?:biome\.jsonc?|oxlint\.config\.ts|knip\.jsonc|doctor\.config\.json|lint-staged\.config\.mjs|eslint\.config\.\w+|\.prettierrc|tsconfig\.json|playwright\.config\.ts|vitest\.\S+\.mts|\.madgerc|\.gitignore|package\.json)$/;

function file(path: string, added: string[] = ["a"], more: Partial<ChangedFile> = {}): ChangedFile {
  return { added, path, removed: [], status: "changed", ...more };
}
const needed = (...files: ChangedFile[]) => reviewAnswer(files).needed;

describe("A second reader is always needed", () => {
  test.each([
    ["money", "convex/crm/invoiceCommands.ts"],
    ["money on a screen", "src/components/portal/paymentLinks/PaymentLinkRow.tsx"],
    ["messages", "convex/lib/bookingEmailContent.ts"],
    ["consent", "src/components/portal/travellerApp/parts/invites/inviteWords.ts"],
    ["sign-in", "convex/auth.ts"],
    ["roles", "src/lib/portal/rolePermissions.js"],
    ["deletion", "convex/lib/accountErasure.ts"],
    ["retention", "convex/crm/lib/retentionSchedule.ts"],
    ["the data's shape", "convex/schema.ts"],
    ["a migration", "convex/crm/closedLeadStageMigration.ts"],
    ["an import", "convex/crm/importProcessor.ts"],
    ["a passport reader", "convex/crm/lib/passportNameExtraction.ts"],
    ["legal text", "src/app/(public)/privacy-policy/page.js"],
    ["a workflow", ".github/workflows/hosted-quality.yml"],
    ["a guard", "tools/oxlint/citius/owners.ts"],
    ["the reviewed list", "tools/oxlint/citius/allowances.json"],
    ["a baseline", "config/release/lint-baseline.json"],
    ["the test settings", "vitest.convex.config.mts"],
    ["the guards page", "docs/agents/guards.md"],
    ["packages", "bun.lock"],
    ["anything unknown", "src/lib/portal/dayGroups.ts"],
  ])("%s", (_what, path) => {
    expect(needed(file(path))).toBe(true);
  });

  test("when a plain screen changes a price, a permission or a delete", () => {
    const path = "src/components/portal/workspace/HomeCard.tsx";
    expect(needed(file(path, ["<b>{formatMoney(row.total)}</b>"]))).toBe(true);
    expect(needed(file(path, ["{row.canEdit ? <Edit /> : null}"]))).toBe(true);
    expect(needed(file(path, [], { removed: ["if (!canSeeRow(row)) return null;"] }))).toBe(true);
    expect(needed(file(path, ["<button onClick={() => removeTrip(id)}>"]))).toBe(true);
    expect(needed(file(path, ["{/* biome-ignore lint/a11y: later */}"]))).toBe(true);
  });

  test("when a test loses a line, is skipped or goes away", () => {
    const path = "src/lib/portal/dayGroups.test.ts";
    expect(needed(file(path, ["x"], { removed: ["expect(a).toBe(1);"] }))).toBe(true);
    expect(needed(file(path, ["test.skip('later', () => {});"]))).toBe(true);
    expect(needed(file(path, [], { status: "deleted" }))).toBe(true);
  });

  test("when a sensitive file is moved to a harmless name", () => {
    const moved = { previousPath: "convex/crm/invoiceCommands.ts", status: "renamed" as const };
    expect(needed(file("src/components/Plain.tsx", [], moved))).toBe(true);
  });

  test("when one of many files is sensitive, and when there is nothing to judge", () => {
    expect(needed(file("docs/UX_MAP.md"), file("convex/bookings.ts"))).toBe(true);
    expect(needed()).toBe(true);
  });
});

describe("The checks themselves cannot be changed without a second reader", () => {
  test(
    "One changed line, a deletion or a move of any such file in the project",
    async () => {
      const listed = await runChild("git", ["ls-files"], {
        cwd: resolve(import.meta.dir, "../.."),
      });
      const locked = listed.stdout
        .split("\n")
        .filter((path) => LOCKED.test(path) && !path.startsWith("vendor/"));
      expect(locked.length).toBeGreaterThan(100);
      const open = locked.filter(
        (path) =>
          !(
            needed(file(path, ["x"], { removed: ["y"] })) &&
            needed(file(path, [], { status: "deleted" })) &&
            needed(file("docs/plain.md", [], { previousPath: path, status: "renamed" }))
          )
      );
      expect(open).toEqual([]);
    },
    CHILD_TEST_TIMEOUT_MS
  );
});

describe("A second reader is not needed", () => {
  test("for plain documents, added tests and small changes to how a screen looks", () => {
    expect(needed(file("docs/UX_MAP.md"))).toBe(false);
    expect(needed(file("src/lib/portal/dayGroups.test.ts", ["test('x', () => {});"]))).toBe(false);
    expect(needed(file("src/components/home/Hero.js"))).toBe(false);
    expect(needed(file("src/components/portal/dashboard/homeModel.js"))).toBe(true);
    const digest = `export const SOURCE = "${"0a".repeat(32)}";`;
    expect(needed(file("convex/e2eDeploymentIdentity.ts", [digest]))).toBe(false);
    expect(needed(file("convex/e2eDeploymentIdentity.ts", [digest, "allow = true;"]))).toBe(true);
    expect(needed(file("src/components/home/Hero.jsx", ['<h1 className="text-lg">Hi</h1>']))).toBe(
      false
    );
  });
});

test("The most sensitive file is read first, before its test", () => {
  const answer = reviewAnswer([
    file("docs/agents/guards.md"),
    file("convex/crm/invoiceCommands.test.ts", ["x"], { removed: ["y", "z", "w"] }),
    file("convex/crm/invoiceCommands.ts"),
  ]);
  expect(answer.readFirst[0]).toBe("convex/crm/invoiceCommands.ts");
  expect(answer.reasons[0]?.why).toContain("money");
});

test("Reasons and files come by risk, money first and the checks themselves after the data", () => {
  const { readFirst, reasons } = reviewAnswer([
    file("config/guards/quick.ts"),
    file("convex/crm/closedLeadStageMigration.ts"),
    file("convex/lib/notificationText.ts"),
    file("convex/lib/guestContacts.ts"),
    file("convex/crm/activityRetention.ts"),
    file("convex/auth.ts"),
    file("convex/crm/invoiceCommands.ts"),
  ]);
  expect(reasons.map(({ risk }) => risk)).toEqual([
    "money",
    "sign-in and permissions",
    "deletion and retention",
    "personal data",
    "messages to people",
    "stored data and migrations",
    "the checks themselves",
  ]);
  expect(readFirst[0]).toBe("convex/crm/invoiceCommands.ts");
  expect(readFirst.at(-1)).toBe("config/guards/quick.ts");
});

test("Reads a real git diff, with new, moved, deleted and binary files", () => {
  const diff = `diff --git a/src/a b.ts b/src/a b.ts
index 1..2 100644
--- a/src/a b.ts\t
+++ b/src/a b.ts\t
@@ -1 +1 @@
-old
+new
diff --git a/one.ts b/two.ts
similarity index 90%
rename from one.ts
rename to two.ts
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-x
diff --git a/p.png b/p.png
new file mode 100644
Binary files /dev/null and b/p.png differ
`;
  expect(readDiff(diff)).toEqual([
    {
      added: ["new"],
      path: "src/a b.ts",
      previousPath: undefined,
      removed: ["old"],
      status: "changed",
    },
    { added: [], path: "two.ts", previousPath: "one.ts", removed: [], status: "renamed" },
    { added: [], path: "gone.ts", previousPath: undefined, removed: ["x"], status: "deleted" },
    { added: ["(binary)"], path: "p.png", previousPath: undefined, removed: [], status: "added" },
  ]);
});
