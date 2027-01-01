import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import { whatDirectorsHave } from "../../helpers/directors";
import { expectNothingDead, type Known, openMain } from "../../helpers/everyButton";
import { workspaceOf } from "../../helpers/workspacePages";

/** everyButton.spec.ts presses what Directors have. Each other role presses what they do not. */
for (const role of E2E_ROLE_PROFILE_KEYS.filter((key) => key !== "admin")) {
  const { pages } = workspaceOf(role);

  test(`${role}: every button and link that Directors do not have does something`, async ({
    openAs,
  }) => {
    test.setTimeout(240_000);
    // Read first, and closed: a tab left open behind shares its address in memory, and would open the
    // records of the one in front too.
    const admin = await openAs("admin", { saveData: true });
    const known = new Map<string, Known | undefined>();
    for (const target of pages) {
      known.set(target.href, await whatDirectorsHave(target, (own) => openMain(admin, own)));
    }
    await admin.close();
    const page = await openAs(role, { saveData: true });
    for (const target of pages) {
      await test.step(target.label, () =>
        expectNothingDead(page, role, () => openMain(page, target), known.get(target.href))
      );
    }
  });
}
