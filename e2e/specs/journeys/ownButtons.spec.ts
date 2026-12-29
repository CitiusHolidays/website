import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import { whatDirectorsHave } from "../../helpers/directors";
import { expectNothingDead, openMain } from "../../helpers/everyButton";
import { workspaceOf } from "../../helpers/workspacePages";

/** everyButton.spec.ts presses what Directors have. Each other role presses what they do not. */
for (const role of E2E_ROLE_PROFILE_KEYS.filter((key) => key !== "admin")) {
  const { pages } = workspaceOf(role);

  test(`${role}: every button and link that Directors do not have does something`, async ({
    openAs,
  }) => {
    test.setTimeout(240_000);
    const page = await openAs(role, { saveData: true });
    const admin = await openAs("admin", { saveData: true });
    for (const target of pages) {
      const known = await whatDirectorsHave(target, (own) => openMain(admin, own));
      await test.step(target.label, () =>
        expectNothingDead(page, role, () => openMain(page, target), known)
      );
    }
  });
}
