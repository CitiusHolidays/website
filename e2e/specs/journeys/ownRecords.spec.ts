import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { listsToPress } from "../../helpers/companyRecords";
import { whatDirectorsHave } from "../../helpers/directors";
import { expectNothingDead, openFirstRecord } from "../../helpers/everyButton";
import { workspaceOf } from "../../helpers/workspacePages";

/** The lists of a page whose records open for this role, each by its tab when it has one. */
const recordsOn = (href: string, role: E2eRoleProfileKey) =>
  listsToPress(href, role).filter(({ isNew, opens }) => opens && !isNew);

/** ownButtons.spec.ts for records: what a role has there and Directors do not. */
for (const role of E2E_ROLE_PROFILE_KEYS.filter((key) => key !== "admin")) {
  const { pages } = workspaceOf(role);

  test(`${role}: every button and link of a record that Directors do not have does something`, async ({
    openAs,
  }) => {
    test.setTimeout(240_000);
    const page = await openAs(role, { saveData: true });
    const admin = await openAs("admin", { saveData: true });
    for (const target of pages) {
      for (const { tab } of recordsOn(target.href, role)) {
        const known = await whatDirectorsHave(
          target,
          (own) => openFirstRecord(admin, own, tab),
          `record ${tab ?? ""}`
        );
        await test.step(`a record of ${target.label}${tab ? `, ${tab}` : ""}`, () =>
          expectNothingDead(page, role, () => openFirstRecord(page, target, tab), known));
      }
    }
  });
}
