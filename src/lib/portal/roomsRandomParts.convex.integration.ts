import { afterAll, beforeAll } from "vitest";
import { roomPart } from "../../../convex/crm/lib/roomPart";

/**
 * The random trips of `roomsRandom` once more, with every change of more than three people saved in
 * parts, as a change of more than 300 is.
 */
const { people } = roomPart;
beforeAll(() => {
  roomPart.people = 3;
});
afterAll(() => {
  roomPart.people = people;
});

await import("./roomsRandom.convex.integration");
