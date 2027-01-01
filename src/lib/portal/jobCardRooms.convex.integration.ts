import { expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import { addPerson, NOW, staff, testDb, trip } from "../../../convex/crm/operations.fixture";
import { buildJobCardCommandCenter } from "./jobCardCommandCenter";

test("the Job Card counts the people who have a room, each once, and no hotels", async () => {
  const t = testDb();
  const [head, jobCardId] = await Promise.all([
    staff(t, "Ops Head", ["Operations Head"]),
    trip(t, "JC-1", { confirmedPax: 9 }),
  ]);
  const stamps = { createdAt: NOW, createdBy: "ops", jobCardId, updatedAt: NOW };
  await t.run(async (ctx) => {
    for (const name of ["Grand", "Riverside"]) {
      await ctx.db.insert("hotels", { ...stamps, city: "Goa", name });
    }
  });
  const typed = await addPerson(head, jobCardId, "Asha", { hotelAllocation: "Room 201" });
  await addPerson(head, jobCardId, "Bela", { hotelAllocation: "Room 201" });
  await addPerson(head, jobCardId, "Chirag", { hotelAllocation: "The Grand Hotel" });
  await addPerson(head, jobCardId, "Divya", { hotelAllocation: "Twin" });
  await addPerson(head, jobCardId, "Esha");
  const gone = await addPerson(head, jobCardId, "Farhan", { hotelAllocation: "Room 202" });
  await t.run(async (ctx) => {
    await ctx.db.patch("travellers", gone, { cancellation: true });
    // Also given in the rooms panel: still one person.
    await ctx.db.insert("roomingListEntries", {
      ...stamps,
      roomNumber: "Room 201",
      roomType: "Twin",
      travellerId: typed,
    });
  });
  const card = await head.as.query(api.crm.jobCards.getCommandCenter, { jobCardId });
  const rooms = buildJobCardCommandCenter(card).readinessSections.find(
    ({ key }) => key === "hotels"
  );
  expect(rooms).toMatchObject({ done: 2, total: 9 });
});
