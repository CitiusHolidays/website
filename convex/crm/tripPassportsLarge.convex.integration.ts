import { afterEach, expect, test } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  endHarness,
  NOW,
  passportPage,
  person,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";

afterEach(endHarness);

test("300 passports go from drop to list without a person touching one", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const dropId = await h.startDrop(trip, 300);
  for (let index = 0; index < 300; index += 1) {
    const response = await h.send(dropId, passportBytes(passportPage(person(index))));
    expect(response.status).toBe(200);
  }
  await h.endDrop(dropId);
  await h.settle();
  expect(await h.progress(trip)).toMatchObject({ failed: 0, made: 300, waiting: 0 });
  expect(await h.all("travellers")).toHaveLength(300);
  expect((await h.bells()).map((bell) => bell.title)).toEqual(["JC-0001-ES: 300 passports read"]);
  expect(h.drive.folders()).toHaveLength(1);
  expect(Date.now()).toBeGreaterThanOrEqual(NOW);
}, 120_000);
