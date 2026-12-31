import type { Doc } from "../../_generated/dataModel";
import { resolveRoomCategory } from "../../lib/roomTypes";

/**
 * The room as it is written on a traveller (`hotelAllocation`), where the Travellers and rooming
 * pages and the ROOM column of the rooming sheet read it. A child on an extra bed says so there, so the hotel gets it.
 */
const EXTRA_BED = " (extra bed)";
const SPACES = /\s+/g;

export const roomText = (room: string, onExtraBed: boolean) =>
  onExtraBed ? `${room}${EXTRA_BED}` : room;

/**
 * The room written on a traveller, or null. The rooming import writes the kind of room ("Twin")
 * into the same field, and a kind of room is not yet a room.
 */
export function writtenRoom(traveller: Pick<Doc<"travellers">, "hotelAllocation">) {
  const text = traveller.hotelAllocation?.trim() ?? "";
  const room = text.endsWith(EXTRA_BED) ? text.slice(0, -EXTRA_BED.length).trim() : text;
  return room && !resolveRoomCategory(room) ? room : null;
}

export const isOnExtraBed = (traveller: Pick<Doc<"travellers">, "hotelAllocation">) =>
  traveller.hotelAllocation?.trim().endsWith(EXTRA_BED) === true;

/** "room  3" and "Room 3" are one room. */
export const roomKey = (room: string) => room.trim().replace(SPACES, " ").toLowerCase();

/** Hands out "Room 1", "Room 2", passing over every name in use. */
export function roomNamer(inUse: Iterable<string>) {
  const taken = new Set([...inUse].map(roomKey));
  let number = 0;
  return () => {
    do {
      number += 1;
    } while (taken.has(`room ${number}`));
    return `Room ${number}`;
  };
}
