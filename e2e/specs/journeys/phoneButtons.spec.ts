import { test } from "../../fixtures/portalTest";
import { expectNoDeadButtons, openMain } from "../../helpers/everyButton";
import { workspaceOf } from "../../helpers/workspacePages";

/** A phone draws its lists as cards and folds its filters, so its buttons are pressed on their own. */
for (const target of workspaceOf("admin").pages) {
  test(`admin: every button of ${target.label} on a phone does something`, async ({ openAs }) => {
    const page = await openAs("admin", { phone: true, saveData: true });
    await expectNoDeadButtons(page, () => openMain(page, target));
  });
}
