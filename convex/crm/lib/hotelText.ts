import type { Doc } from "../../_generated/dataModel";
import { ROOM_BEDS } from "./roomPlan";
import { roomKey, writtenRoom } from "./roomText";

/**
 * A traveller has one text for the room, and the "Hotel" and "Hotel Allocation" columns of our own
 * sheets write the name of the hotel into it. That is no room. Such a text is known by its trip: it is
 * the name of one of the trip's hotels, or more people of one group share it than any room holds. It
 * stays on the traveller as it is; everything that asks for a room passes it over.
 */
type Guest = Pick<Doc<"travellers">, "hotelAllocation" | "travelBatchId">;

/** More people than this in one room there cannot be. */
export const MOST_IN_A_ROOM = Math.max(...Object.values(ROOM_BEDS));

const NUMBERED_ROOM = /^room \d+$/;
const FILLERS = /\b(?:hotels?|the)\b|[^\p{L}\p{N}]+/gu;
const LETTERS = /\p{L}/gu;
const LEAST_LETTERS = 5;

/** "Grand Palace" and "The Grand Palace Hotel" are one name. Little is left of "101 Hotel", so it stays. */
export function hotelKey(text: string) {
  const plain = roomKey(text);
  const name = plain.replace(FILLERS, " ").trim().replace(/ +/g, " ");
  return (name.match(LETTERS) ?? []).length >= LEAST_LETTERS ? name : plain;
}

/**
 * The key of the text a guest has for a room, where it could also be a hotel. Absent for a room the CRM
 * named, "Room 12", which is never one.
 */
export function hotelCandidate(guest: Guest) {
  const room = writtenRoom(guest);
  return room === null || NUMBERED_ROOM.test(roomKey(room)) ? undefined : hotelKey(room);
}

const groupText = (guest: Guest, key: string) => `${guest.travelBatchId ?? ""}|${key}`;

/** Whether the text of a guest is the name of a hotel. `guests`: everybody who travels on the trip. */
export function hotelTextsAmong(
  guests: readonly Guest[],
  hotels: readonly Pick<Doc<"hotels">, "name">[]
) {
  const names = new Set(hotels.map(({ name }) => hotelKey(name)));
  const sharing = new Map<string, number>();
  for (const guest of guests) {
    const key = hotelCandidate(guest);
    if (key !== undefined) {
      const text = groupText(guest, key);
      sharing.set(text, (sharing.get(text) ?? 0) + 1);
    }
  }
  return (guest: Guest) => {
    const key = hotelCandidate(guest);
    return (
      key !== undefined &&
      (names.has(key) || (sharing.get(groupText(guest, key)) ?? 0) > MOST_IN_A_ROOM)
    );
  };
}
