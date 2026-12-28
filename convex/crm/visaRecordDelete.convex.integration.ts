import { expect, test } from "vitest";
import { api } from "../_generated/api";
import { world } from "./groupWrites.fixture";

const { travellers, visa } = api.crm;

test("deleting a visa record leaves Not Required for a traveller who needs no visa", async () => {
  const w = await world("admin");
  const { travellerId, visaRecordId } = w.mine;
  const statusOf = async (id: typeof travellerId) =>
    (await w.t.run((ctx) => ctx.db.get("travellers", id)))?.visaStatus;
  await w.actor.mutation(travellers.update, { travellerId, visaRequired: false });
  await w.actor.mutation(travellers.update, {
    travellerId: w.theirs.travellerId,
    visaRequired: true,
  });
  await w.actor.mutation(visa.remove, { visaRecordId });
  await w.actor.mutation(visa.removeMany, { visaRecordIds: [w.theirs.visaRecordId] });
  expect([await statusOf(travellerId), await statusOf(w.theirs.travellerId)]).toEqual([
    "Not Required",
    "Not Started",
  ]);
});
