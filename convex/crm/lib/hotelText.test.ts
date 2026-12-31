import { describe, expect, test } from "bun:test";
import { hotelTextsAmong } from "./hotelText";

const sharing = (hotelAllocation: string, count: number) =>
  Array.from({ length: count }, () => ({ hotelAllocation }));
const isHotel = (text: string, count: number, ...hotels: string[]) => {
  const guests = sharing(text, count);
  return hotelTextsAmong(
    guests,
    hotels.map((name) => ({ name }))
  )(guests[0]);
};

describe("The text for a room that is the name of a hotel", () => {
  test("the name of a hotel of the trip, also for one person and written a little otherwise", () => {
    for (const text of [
      "Grand Palace Hotel",
      "grand  palace",
      "The Grand Palace",
      "Grand-Palace",
    ]) {
      expect(isHotel(text, 1, "Grand Palace Hotel")).toBe(true);
    }
    expect(isHotel("Grand Palace Hotel", 1, "Sea View")).toBe(false);
  });

  test("a text more people share than a room holds", () => {
    expect(isHotel("Grand Palace Hotel", 4)).toBe(false);
    expect(isHotel("Grand Palace Hotel", 5)).toBe(true);
  });

  test("a room stays a room: typed by hand, given by the CRM, or like a hotel's number", () => {
    expect(isHotel("101", 2, "101 Hotel")).toBe(false);
    expect(isHotel("Deluxe 4", 4, "Grand Palace")).toBe(false);
    expect(isHotel("Room 12", 9)).toBe(false);
    expect(isHotel("Room 12 (extra bed)", 9)).toBe(false);
  });

  test("a kind of room and an empty text are neither", () => {
    expect(isHotel("Twin", 600, "Twin")).toBe(false);
    expect(isHotel("", 600)).toBe(false);
  });
});
