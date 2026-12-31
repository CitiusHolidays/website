import { describe, expect, test } from "bun:test";
import { PUBLIC_DESTINATIONS } from "@/data/publicDestinations";
import { tripFromTalk } from "./tripFromTalk";

const TODAY = "2027-01-01";
const talk = (...texts: string[]) =>
  texts.map((text) => ({ parts: [{ text, type: "text" }], role: "user" }));
const read = (...texts: string[]) => tripFromTalk(talk(...texts), TODAY);
const place = (...texts: string[]) => read(...texts).destination;

describe("The place a visitor wants", () => {
  test.each([
    ["I want to go to Kerala", "Kerala"],
    ["What is the best time for Kashmir?", "Kashmir"],
    ["bali honeymoon", "Bali"],
    ["We'd love to see Bali, Indonesia", "Bali, Indonesia"],
    ["Planning a trip to Svaneti in May", "Svaneti"],
    ["Is Kailash Mansarovar open in June?", "Kailash Mansarovar"],
    ["Can we fly from Mumbai to Bali?", "Bali"],
    ["We are from Pune and want to visit Japan", "Japan"],
    ["We live in Delhi. Thinking of Vietnam", "Vietnam"],
    ["We went to Goa last year, now we want Sikkim", "Sikkim"],
    ["I have never been to Paris", "Paris"],
    ["Can't wait to see Rome!", "Rome"],
  ])("One place: %j gives %j", (text, expected) => expect(place(text)).toBe(expected));

  test.each([
    ["Srinagar and Gulmarg for a week", "Srinagar and Gulmarg"],
    ["Bali or Phuket?", "Bali or Phuket"],
    ["Is Kerala better than Goa?", "Kerala or Goa"],
    ["We can't decide between Bali and Phuket", "Bali or Phuket"],
    ["Paris, Rome and Venice", "Paris, Rome and Venice"],
    ["Srinagar and then Gulmarg", "Srinagar and Gulmarg"],
    ["Munnar, Kerala", "Munnar, Kerala"],
    ["Varanasi and Vindhyachal please", "Varanasi and Vindhyachal"],
    ["I was thinking Bali but my wife prefers Greece", "Bali or Greece"],
    ["Paris, Rome, Venice, Prague and Vienna", ""],
  ])("Several places: %j gives %j", (text, expected) => expect(place(text)).toBe(expected));

  test.each([
    ["not Bali", ""],
    ["Somewhere warm, not Bali", ""],
    ["Not Bali, somewhere in Vietnam", "Vietnam"],
    ["Anything but Goa", ""],
    ["Vietnam instead of Bali", "Vietnam"],
    ["Instead of Bali, Vietnam", "Vietnam"],
    ["I don't want to go to Bali, Goa or Phuket", ""],
    ["Bali is too crowded, what about Lombok?", "Lombok"],
    ["Not Bali but Lombok", "Lombok"],
    ["Bali nahi, Goa jana hai", "Goa"],
    ["not Bali, Goa", ""],
    ["Pas Bali", ""],
    ["Bali? Maybe not.", ""],
    ["North Korea? No thanks, South Korea", "South Korea"],
    ["Dubai chahiye nahi", ""],
    ["ไม่ไป Bali", ""],
  ])("Turned down: %j gives %j", (text, expected) => expect(place(text)).toBe(expected));

  test.each([
    [["I want to go to Bali", "Actually, let's do Kerala"], "Kerala"],
    [["I want to go to Bali", "No, not Bali"], ""],
    [["Bali. No, wait, Goa"], "Goa"],
    [["I want to go to Kashmir", "Do we need a visa for Nepal?"], "Kashmir"],
    [["I want to go to Kashmir", "What about Ladakh instead?"], "Ladakh"],
    [["Tell me about Kashmir", "And Ladakh?"], "Kashmir or Ladakh"],
    [["We want to visit Srinagar", "Add Gulmarg too"], "Srinagar and Gulmarg"],
    [["A trip to Bali", "Somewhere else please"], ""],
    [["A trip to Bali", "What should we pack?", "We are 4"], "Bali"],
  ])("Over the talk: %j gives %j", (texts, expected) => expect(place(...texts)).toBe(expected));

  test.each([
    "Where should we go in May?",
    "What is the phone number of the Mumbai office?",
    "Do you plan weddings?",
    "We had turkey for lunch",
    "A family reunion for 20 people",
    "Take us somewhere quiet",
    "We are flying from Delhi",
    "I want to surprise my friend Jordan",
    "We want to go to Grandma's house",
    "We loved Bali and want something similar",
    "Something like Bali but cheaper",
    "Can I visit Citius on Monday?",
  ])("No place wanted: %j leaves the field empty", (text) => expect(place(text)).toBe(""));

  test.each([
    ["kashmeer trip", "Kashmir"],
    ["KEDARNAATH YATRA", "Kedarnath"],
    ["Laddakh in june", "Ladakh"],
    ["trip to Srinagr", "Srinagar"],
    ["Bangalore to Ooty", "Ooty"],
    ["हम केरल जाना चाहते हैं", "Kerala"],
    ["मुंबई से दुबई जाना है", "Dubai"],
    ["बाली नहीं, गोवा जाना है", "Goa"],
    ["जापान", "Japan"],
    ["Türkiye or Turkey", "Türkiye"],
  ])("Another spelling: %j gives %j", (text, expected) => expect(place(text)).toBe(expected));

  test("Knows every place the site features", () => {
    for (const { name } of PUBLIC_DESTINATIONS) {
      expect([name, place(`We want to visit ${name}`)]).not.toEqual([name, ""]);
    }
  });

  test.each([
    [
      "What should I know before planning Kailash Mansarovar or another pilgrimage route with Citius?",
      "Kailash Mansarovar",
    ],
    [
      "I'm thinking about Udaipur. Ask me a few questions, then suggest how Citius could plan it.",
      "Udaipur",
    ],
    [
      "I want to explore a destination with Citius. Ask me the most useful questions before you suggest where to go.",
      "",
    ],
  ])("The window's own first questions: %j gives %j", (text, expected) =>
    expect(place(text)).toBe(expected)
  );

  test("Never takes a place from an answer", () => {
    const answer = {
      parts: [{ text: "Try Bali, Phuket or Goa.", type: "text" }],
      role: "assistant",
    };
    expect(tripFromTalk([...talk("Somewhere by the sea"), answer], TODAY).destination).toBe("");
    expect(tripFromTalk([], TODAY)).toEqual({ destination: "", paxCount: "", travelStartDate: "" });
  });
});

describe("How many people", () => {
  test.each([
    ["We are 6 people", "6"],
    ["there are six of us", "6"],
    ["a family of 4", "4"],
    ["We are 12, travelling in May", "12"],
    ["2 adults and 2 kids", "4"],
    ["two adults and a child", "3"],
    ["an offsite for 250 delegates", "250"],
    ["I am travelling alone", "1"],
    ["4 or 5 people", ""],
    ["10-12 pax", ""],
    ["at least 20 people", ""],
    ["20 people from Delhi and 30 people from Pune", ""],
    ["We are 3 days in Goa", ""],
    ["4 nights in a 5 star hotel", ""],
    ["2 kids", ""],
  ])("%j gives %j", (text, expected) => expect(read(text).paxCount).toBe(expected));

  test("The newest number counts", () => {
    expect(read("We are 4 people", "Kerala in May", "Now we are 6 people").paxCount).toBe("6");
    expect(read("We are 4 people", "maybe 4 or 5 people").paxCount).toBe("");
  });
});

describe("The day the trip starts", () => {
  test.each([
    ["from 12 October", "2027-10-12"],
    ["October 12th, 2028", "2028-10-12"],
    ["12-18 October 2027", "2027-10-12"],
    ["12 October to 18 October", "2027-10-12"],
    ["on 2027-03-04", "2027-03-04"],
    ["on 25/12/2027", "2027-12-25"],
    ["on 05/06/2027", ""],
    ["We arrive 15/06/2027 and leave 20/06/2027", "2027-06-15"],
    ["in October", ""],
    ["12 October or 20 November", ""],
    ["31 February", ""],
    ["on 3 March 2020", ""],
    ["we must be back by 12 October", ""],
    ["my passport expires on 12 October 2027", ""],
    ["we may take 2 kids", ""],
  ])("%j gives %j", (text, expected) => expect(read(text).travelStartDate).toBe(expected));

  test("A day without a year is the next one to come", () => {
    expect(tripFromTalk(talk("on 5 January"), "2027-01-06").travelStartDate).toBe("2028-01-05");
    expect(tripFromTalk(talk("on 5 January"), "2027-01-05").travelStartDate).toBe("2027-01-05");
  });
});
