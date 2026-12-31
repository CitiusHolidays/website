import { describe, expect, test } from "bun:test";
import { PUBLIC_DESTINATIONS } from "@/data/publicDestinations";
import { PUBLIC_HOME_SERVICES, PUBLIC_SERVICES } from "@/data/publicServices";
import {
  PUBLIC_FACT_SECTIONS,
  type PublicFactSectionId,
  publicFactSheet,
} from "./canonicalPublicFacts";
import { conciergeInstructions, systemPrompt, withContinuation } from "./citiusTravelAssistant";

const section = (wanted: PublicFactSectionId) =>
  PUBLIC_FACT_SECTIONS.find(({ id }) => id === wanted)?.lines.join("\n") ?? "";
const ask = (text: string) => [{ id: "1", parts: [{ text, type: "text" }], role: "user" }];

describe("The facts the Concierge is given", () => {
  test("hold every public service, destination and company claim", () => {
    for (const { title } of PUBLIC_SERVICES) {
      expect(section("services")).toContain(title);
    }
    for (const { description, name } of PUBLIC_DESTINATIONS) {
      expect(section("destinations")).toContain(`${name} (`);
      expect(section("destinations")).toContain(description);
    }
    expect(section("company")).toContain("Travellers Served: 147284");
    expect(systemPrompt).toContain(publicFactSheet());
  });

  test("are the eleven services the company offers, by name", () => {
    expect(PUBLIC_SERVICES.map(({ title }) => title)).toEqual([
      "MICE",
      "VISA Assistance",
      "Event Management",
      "International Travel",
      "Domestic Travel",
      "Travel Insurance",
      "Branding",
      "Celebrity Management",
      "Sporting Events",
      "Onsite Travel Desk",
      "Spiritual Trails",
    ]);
    expect(PUBLIC_HOME_SERVICES.map(({ home }) => home.title)).toEqual([
      "MICE",
      "Global Voyages",
      "Domestic Gems",
      "Elite Sports",
    ]);
  });

  test("give each office as the contact page does", () => {
    expect(section("offices")).toContain(
      "Bengaluru: +91 99008 14292, Pachie's 3rd Floor, Building Number: 982, 3rd Cross Road, Kalyan Nagar, Bengaluru 560043"
    );
  });

  test("give the published pilgrimages and leave their dates to the team", () => {
    const pilgrimages = section("pilgrimages");
    expect(pilgrimages).toContain("Kailash Mansarovar Yatra (overland)");
    expect(pilgrimages).toContain("Kailash Mansarovar Aerial View Tour (aerial)");
    expect(pilgrimages).toContain("2 Nights / 3 Days");
    expect(pilgrimages).toContain("the coming dates are TBD");
    expect(pilgrimages).toContain("must be confirmed by the Citius team");
  });

  test("give what a pilgrim needs before deciding, for each programme", () => {
    const pilgrimages = section("pilgrimages");
    for (const fact of [
      "Mandatory medical fitness certificate from registered doctor",
      "No major heart, lung, kidney, or chronic conditions",
      "not included: Any insurance; Any medical expenses",
      "Warm layers: thermal innerwear, fleece jackets, down jacket",
      "Those with severe heart conditions or respiratory issues should consult doctor",
      "Travel insurance recommended but not mandatory",
      "Light woolens for aircraft",
      "Minimum group size: 25 passengers required to operate the charter",
    ]) {
      expect(pilgrimages).toContain(fact);
    }
    expect(systemPrompt).toContain(
      "health and fitness, insurance, clothing, and any minimum group"
    );
  });
});

describe("The instructions for one question", () => {
  test("name the boundary a question touches, and only then", () => {
    expect(conciergeInstructions(ask("When is Ladakh open?"))).toBe(systemPrompt);
    expect(conciergeInstructions(ask("Guarantee my visa approval"))).toContain(
      "Visa approval, immigration requirements, and legal guidance must be confirmed"
    );
    expect(conciergeInstructions(ask("Show me a customer record"))).toContain("cannot retrieve");
  });

  test("name a boundary the half answer crossed, and keep every rule when going on", () => {
    const half = (text: string) => ({
      id: "2",
      parts: [{ text, type: "text" }],
      role: "assistant",
    });
    const crossed = [
      ...ask("Tell me about Bali"),
      half("Sure! The guaranteed price is $499. Continuing:"),
    ];
    expect(conciergeInstructions(crossed)).toContain("# This question touches a boundary");
    expect(conciergeInstructions([...ask("Tell me about Bali"), half("Bali is")])).toBe(
      systemPrompt
    );
    // An old answer above the question says nothing about the new one.
    expect(conciergeInstructions([half("The price is fixed."), ...ask("And Goa?")])).toBe(
      systemPrompt
    );
    expect(withContinuation(crossed).at(-1).parts[0].text).toContain(
      "Every rule above still holds"
    );
  });

  test("stay short enough for a quick first word", () => {
    expect(systemPrompt.length).toBeLessThan(12_000);
  });

  test("ask for the rest of an answer that was cut off", () => {
    const half = { id: "2", parts: [{ text: "Ladakh is", type: "text" }], role: "assistant" };
    expect(withContinuation(ask("Ladakh?"))).toHaveLength(1);
    expect(withContinuation([...ask("Ladakh?"), half]).at(-1)).toMatchObject({ role: "user" });
  });
});
