import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

describe("Staff import", () => {
  test.each([true, false])(
    "a row with 31 February is not imported, others are (dry run: %s)",
    async (dryRun) => {
      const t = convexTest({ modules, schema });
      const row = { name: "Synthetic", roles: ["Sales"] };
      const { results, summary } = await t.mutation(internal.crm.staffImport.bulkImportStaff, {
        dryRun,
        employees: [
          { ...row, email: "bad@example.invalid", joiningDate: "2026-02-31" },
          { ...row, email: "good@example.invalid", joiningDate: "2026-02-28" },
        ],
      });
      expect(summary).toMatchObject({ created: 1, errors: 1 });
      expect(results[0]?.message).toContain("31/02/2026 is not a real date");
    }
  );

  test("keeps a deactivated leaver inactive while new staff rows start active", async () => {
    const t = convexTest({ modules, schema });
    await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: false,
        createdAt: 1,
        email: "left@citius.in",
        emailNormalized: "left@citius.in",
        mobile: "old",
        name: "Left Last Year",
        roles: ["Sales"],
        updatedAt: 1,
      })
    );

    const result = await t.mutation(internal.crm.staffImport.bulkImportStaff, {
      employees: [
        {
          email: "left@citius.in",
          mobile: "9686949608",
          name: "Left Last Year",
          roles: ["Sales"],
        },
        {
          email: "new.hire@citius.in",
          name: "New Hire",
          roles: ["Sales"],
        },
      ],
    });

    expect(result.summary).toEqual({ created: 1, errors: 0, skipped: 0, updated: 1 });
    const staff = await t.run((ctx) => ctx.db.query("staffUsers").collect());
    expect(staff.find((row) => row.emailNormalized === "left@citius.in")).toMatchObject({
      active: false,
      mobile: "9686949608",
    });
    expect(staff.find((row) => row.emailNormalized === "new.hire@citius.in")).toMatchObject({
      active: true,
      name: "New Hire",
      roles: ["Sales"],
    });
  });

  test("starts a sign-in again that an earlier import never finished", async () => {
    const t = convexTest({ modules, schema });
    const employees = ["never.set.up", "signed.in", "left"].map((name) => ({
      email: `${name}@citius.test`,
      name,
      roles: ["Sales"],
    }));
    await t.run((ctx) =>
      Promise.all(
        employees.map(({ email, name }) =>
          ctx.db.insert("staffUsers", {
            active: name !== "left",
            ...(name === "signed.in"
              ? { authUserId: "auth|signed-in" }
              : { pendingPasswordSetup: true }),
            createdAt: 1,
            email,
            emailNormalized: email,
            name,
            pendingPasswordSetup: name !== "signed.in",
            roles: ["Sales"],
            updatedAt: 1,
          })
        )
      )
    );
    // The clock stands still, so what is scheduled stays to be read and nothing leaves the test.
    vi.useFakeTimers();
    try {
      await t.mutation(internal.crm.staffImport.bulkImportStaff, {
        employees,
        provisionAuth: true,
      });
      const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      expect(scheduled.map(({ args }) => args[0].email)).toEqual(["never.set.up@citius.test"]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
