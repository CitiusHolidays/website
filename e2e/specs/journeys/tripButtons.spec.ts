import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { whatDirectorsHave } from "../../helpers/directors";
import { expectNothingDead } from "../../helpers/everyButton";
import {
  expectLoadedWithoutError,
  recordDrawer,
  type WorkspacePage,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/**
 * The menu has one line for the trips, and it opens the view a person chose last. So the other button
 * journeys see one view of the three and no trip. This one presses each view, a trip's own page, and
 * what each step of that trip opens.
 */
const TRIPS = "/portal/operations";
const VIEWS = ["To do", "Trips", "Calendar"] as const;
const TRIP = "A trip";

const tripsOf = (role: E2eRoleProfileKey) =>
  workspaceOf(role).pages.find(({ href }) => href === TRIPS);

async function openAddress(page: Page, address: string) {
  await page.goto(address);
  const main = workspaceMain(page);
  await expect(main.getByRole("heading").filter({ visible: true }).first()).toBeVisible();
  await expectLoadedWithoutError(main);
  return main;
}

/** The views this role has, and the made-up company's trip, each by its address. */
async function placesFor(page: Page) {
  const main = await openAddress(page, `${TRIPS}/trips`);
  const views = await main
    .getByRole("navigation", { name: "Three ways to see the trips" })
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  const trip = main.getByRole("link", { name: /^Journey Textiles/ }).first();
  await expect(trip).toBeVisible();
  return new Map([
    ...VIEWS.map((name) => [name, views.find((href) => href.endsWith(viewPath(name)))] as const),
    [TRIP, (await trip.getAttribute("href")) ?? undefined] as const,
  ]);
}

const viewPath = (name: string) => `/${name.toLowerCase().replace(" ", "")}`;

for (const phone of [false, true]) {
  for (const place of [...VIEWS, TRIP]) {
    test(`admin: every button and link of ${place}${phone ? " on a phone" : ""} does something`, async ({
      openAs,
    }) => {
      test.setTimeout(120_000);
      const page = await openAs("admin", { phone, saveData: true });
      const address = (await placesFor(page)).get(place);
      const pressed = await expectNothingDead(page, "admin", () =>
        openAddress(page, address ?? "")
      );
      expect(pressed.length).toBeGreaterThan(0);
    });
  }
}

test("admin: every button and link of what a trip's steps open does something", async ({
  openAs,
}) => {
  test.setTimeout(240_000);
  const page = await openAs("admin", { saveData: true });
  const trip = (await placesFor(page)).get(TRIP) ?? "";
  const main = await openAddress(page, trip);
  const steps = main.locator("button.ops-step").filter({ visible: true });
  const things = new Map<string, string>();
  for (const [index, name] of (await steps.allInnerTexts()).entries()) {
    await openAddress(page, trip);
    await steps.nth(index).click();
    await expect(page).toHaveURL((url) => url.searchParams.has("thing"));
    things.set(new URL(page.url()).searchParams.get("thing") ?? "", name);
  }
  expect(things.size).toBeGreaterThan(3);
  for (const [thing, name] of things) {
    await test.step(name.replace(/\s+/g, " "), () =>
      expectNothingDead(page, "admin", async () => {
        await page.goto(`${trip}?thing=${encodeURIComponent(thing)}`);
        const drawer = recordDrawer(page);
        await expect(drawer.getByRole("heading").first()).toBeVisible();
        await expectLoadedWithoutError(drawer);
        return drawer;
      })
    );
  }
});

/** What Directors have in the same place, read once for all roles. */
const knownIn = (page: Page, target: WorkspacePage, place: string) =>
  whatDirectorsHave(
    target,
    async () => openAddress(page, (await placesFor(page)).get(place) ?? ""),
    place
  );

for (const role of E2E_ROLE_PROFILE_KEYS.filter((key) => key !== "admin")) {
  const target = tripsOf(role);
  if (target) {
    test(`${role}: every button and link of the trips that Directors do not have does something`, async ({
      openAs,
    }) => {
      test.setTimeout(240_000);
      const page = await openAs(role, { saveData: true });
      const admin = await openAs("admin", { saveData: true });
      for (const [place, address] of await placesFor(page)) {
        // Who may only look has no view of what there is to do.
        if (address) {
          const known = await knownIn(admin, target, place);
          await test.step(place, () =>
            expectNothingDead(page, role, () => openAddress(page, address), known)
          );
        }
      }
    });
  }
}
