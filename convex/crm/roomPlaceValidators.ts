import { v } from "convex/values";
import { literalUnion } from "../lib/literalValidators";
import { roomTypeValidator } from "../lib/roomTypeValidators";

export const roomPlacedByValidator = literalUnion(["automatic", "staff"]);

/** Somebody's room before or after a change. Null: no room, and nobody decided that. */
const roomPlaceValidator = v.union(
  v.object({
    by: roomPlacedByValidator,
    kind: roomTypeValidator,
    room: v.union(v.string(), v.null()),
  }),
  v.null()
);

export const roomChangeValidator = v.object({
  after: roomPlaceValidator,
  before: roomPlaceValidator,
  travellerId: v.id("travellers"),
});
