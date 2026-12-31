import { describe, expect, test } from "bun:test";
import { PUBLIC_DESTINATIONS } from "@/data/publicDestinations";
import { tripFromTalk } from "./tripFromTalk";
import talks from "./tripFromTalk.fixture.json";

type Row = [talk: string[], destination?: string, paxCount?: string, travelStartDate?: string];

const read = (...texts: string[]) =>
  tripFromTalk(
    texts.map((text) => ({ parts: [{ text, type: "text" }], role: "user" })),
    "2027-01-01"
  );
const rows = (name: string, list: Row[]) =>
  test.each(list)(`${name}: %j`, (talk, destination = "", paxCount = "", travelStartDate = "") =>
    expect(read(...talk)).toEqual({ destination, paxCount, travelStartDate })
  );

describe("What a visitor plainly said of their trip", () => {
  rows("Fills in one plain wish", [
    [
      ["We are 6 people from Mumbai and want to see Kashmir from 24 April. Is that a good time?"],
      "Kashmir",
      "6",
      "2027-04-24",
    ],
    [["Kerala trip"], "Kerala"],
    [["Munnar, Kerala holiday"], "Munnar, Kerala"],
    [["We want to see Kerala", "How is Munnar in June?"], "Kerala"],
    [["Leh Ladakh trip", "10 june 2027", "we are 4"], "Ladakh", "4", "2027-06-10"],
    [["Looking for Rajasthan tour, 4 adults, 15 February 2027"], "Rajasthan", "4", "2027-02-15"],
    [["kashmeer trip"], "Kashmir"],
    [["हम 4 लोग केरल जाना चाहते हैं"], "Kerala", "4"],
    [["Mumbai se Goa jana hai 5 march ko"], "Goa", "", "2027-03-05"],
    [["Adi Kailash yatra"], "Adi Kailash"],
    [["Travel date 18.04.2027, Nepal, 5 pax"], "Nepal", "5", "2027-04-18"],
  ]);

  rows("Takes a question about an office for no wish", [
    [["Are you in Mumbai? Need a trip"]],
    [["Is Citius in Kolkata? Need a package"]],
    [["I want to visit Citius Mumbai"]],
    [["Is it possible to visit you in Kolkata"]],
    [["Is there an office in Mumbai? We want to see Kerala"]],
  ]);

  rows("Keeps the trip through an ok", [
    [["Kerala trip", "4 people", "ok thanks"], "Kerala", "4"],
    [["okay, Kerala trip for 4 people"], "Kerala", "4"],
    [["Kerala trip", "ok, not Kerala"]],
  ]);

  rows("Leaves everything empty at a word it does not know, which may be a doubt", [
    [["Goa trip? Nah"]],
    [["Need the invoice for my Kerala trip"]],
    [["Trip to Goa", "my husband says beaches bore him"]],
    [["Trip to Goa on 5 March 2027", "push it a week"]],
    [["I want Kerala sarees"]],
    [["Not Goa trip for 4 people"]],
    [["I want to go to Bali", "Actually, Kerala"]],
    [["Dubai trip for 3 people", "forget it"]],
    [["I want to cancel my trip to Bhutan"]],
    [["We went to Bali last year"]],
    [["We live in Pune and want a trip"]],
    [["We will be 12 people but 2 may drop. Goa trip"]],
    [["Goa nahi jana"]],
    [["बाली नहीं जाना"]],
    [["ไม่ไป Bali trip"]],
  ]);

  rows("Leaves the place empty when it is not the one place they want", [
    [["Trip to Vietnam and Cambodia"]],
    [["Trip to Kerala", "And Goa?"]],
    [["Kerala trip", "I want to go to Hampta"]],
    [["Kerala trip", "What about Hampta?"]],
    [["Trip for Paris and me"]],
    [["Want to see the Bali of India"]],
    [["Kerala and Hampta trek trip"]],
    [["Is it cold in Ladakh?"]],
    [["Bali"]],
    [["Adi Kailash and Om Parvat tour"]],
    [["My name is Paris Hilton, trip please"]],
    [["My daughter Sydney wants a trip"]],
    [["Need a package. Thanks, Paris"]],
    [["Our factory is in Pune, need an offsite"]],
    [["Delhi school trip"]],
    [["Trip from Delhi and Pune"]],
    [["New Mexico trip"]],
    [["Do you plan weddings?"]],
  ]);

  rows("Takes one number of people that nothing touches", [
    [["a family of six"], "", "6"],
    [["6 people are travelling"], "", "6"],
    [["We are 3 people for 5 days in a 4 star hotel"], "", "3"],
    [["4 people", "make that 5"]],
    [["4 people", "2 people are vegetarian"]],
    [["4 people and my parents"]],
    [["about 20 people"]],
    [["10-12 pax"]],
    [["2 adults and 2 kids"]],
    [["4 people per car"]],
    [["We are 60, retired"]],
    [["one person asked me"]],
  ]);

  rows("Takes one full date that is the start", [
    [["on 2027-03-04"], "", "", "2027-03-04"],
    [["October 12th, 2028"], "", "", "2028-10-12"],
    [["in October"]],
    [["2 may drop out"]],
    [["on 05/06/2027"]],
    [["5 to 9 March"]],
    [["5-9 March 2027"]],
    [["10 October 2027 to 20 October 2027"]],
    [["before 12 October"]],
    [["on 31 February 2027"]],
    [["on 3 March 2020"]],
    [["my passport expires on 12 October 2027"]],
    [["10 March, we could do June"]],
    [["on 5 March 2027", "6th is good"]],
  ]);

  test("A day without a year is the next one to come", () => {
    const from = (today: string) =>
      tripFromTalk([{ parts: [{ text: "on 5 January" }], role: "user" }], today).travelStartDate;
    expect(from("2027-01-05")).toBe("2027-01-05");
    expect(from("2027-01-06")).toBe("2028-01-05");
  });

  test("Knows every place the site features, from the question its card asks", () => {
    for (const { name } of PUBLIC_DESTINATIONS) {
      const card = `I'm thinking about ${name}. Ask me a few questions, then suggest how Citius could plan it.`;
      expect(read(card).destination).toBe(name);
    }
  });

  test("Is never wrong on the talks an independent reader wrote, and fills in a good part of them", () => {
    const wrong = talks.filter(({ date, people, places, talk }) => {
      const trip = read(...talk);
      return !(
        ["", ...places].includes(trip.destination) &&
        ["", people].includes(trip.paxCount) &&
        ["", date].includes(trip.travelStartDate)
      );
    });
    expect(wrong).toEqual([]);
    expect(talks.filter(({ talk }) => read(...talk).destination).length).toBeGreaterThan(30);
  });

  test("Never reads an answer", () => {
    const answer = { parts: [{ text: "A trip to Bali for 4 people?" }], role: "assistant" };
    const nothing = { destination: "", paxCount: "", travelStartDate: "" };
    expect(tripFromTalk([answer], "2027-01-01")).toEqual(nothing);
    expect(tripFromTalk([], "2027-01-01")).toEqual(nothing);
  });
});
