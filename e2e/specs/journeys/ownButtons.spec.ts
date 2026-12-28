import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import { expectNothingDead, type Known, knownOn, openMain } from "../../helpers/everyButton";
import { workspaceOf } from "../../helpers/workspacePages";

/** What Directors have on each page, read once by each worker. */
const directorsButtons = new Map<string, Known>();

/** everyButton.spec.ts presses what Directors have. Each other role presses the buttons that they do not. */
for (const role of E2E_ROLE_PROFILE_KEYS.filter((key) => key !== "admin")) {
  test(`${role}: every button and link that Directors do not have does something`, async ({
    openAs,
  }) => {
    test.setTimeout(240_000);
    const page = await openAs(role, { saveData: true });
    const admin = await openAs("admin", { saveData: true });
    for (const target of workspaceOf(role).pages) {
      const { href, label } = target;
      if (
        !directorsButtons.has(href) &&
        workspaceOf("admin").pages.some((own) => own.href === href)
      ) {
        directorsButtons.set(href, await knownOn(await openMain(admin, target)));
      }
      await test.step(label, () =>
        expectNothingDead(page, role, () => openMain(page, target), directorsButtons.get(href))
      );
    }
  });
}
