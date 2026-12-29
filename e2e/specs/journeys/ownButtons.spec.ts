import type { Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { companyRecordsOn } from "../../helpers/companyRecords";
import {
  expectNothingDead,
  type Known,
  knownOn,
  openFirstRecord,
  openMain,
} from "../../helpers/everyButton";
import { type WorkspacePage, workspaceOf } from "../../helpers/workspacePages";

/** What Directors have on each page and in its records, read once by each worker. */
const directors = new Map<string, Known>();

const recordOn = (href: string, role: E2eRoleProfileKey) =>
  companyRecordsOn(href, role).find(({ opens }) => opens);

async function whatDirectorsHave(admin: Page, { href }: WorkspacePage, ofRecord: boolean) {
  const key = `${href} ${ofRecord}`;
  const target = workspaceOf("admin").pages.find((own) => own.href === href);
  const known = directors.get(key);
  if (known || !target) {
    return known;
  }
  const record = recordOn(href, "admin");
  const part =
    ofRecord && record
      ? await openFirstRecord(admin, target, record.tab)
      : await openMain(admin, target);
  const found = await knownOn(part);
  directors.set(key, found);
  return found;
}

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
      const known = await whatDirectorsHave(admin, target, false);
      await test.step(target.label, () =>
        expectNothingDead(page, role, () => openMain(page, target), known)
      );
    }
  });

  test(`${role}: every button and link of a record that Directors do not have does something`, async ({
    openAs,
  }) => {
    test.setTimeout(240_000);
    const page = await openAs(role, { saveData: true });
    const admin = await openAs("admin", { saveData: true });
    for (const target of pages) {
      const record = recordOn(target.href, role);
      if (record) {
        const known = await whatDirectorsHave(admin, target, true);
        await test.step(`a record of ${target.label}`, () =>
          expectNothingDead(page, role, () => openFirstRecord(page, target, record.tab), known));
      }
    }
  });
}
