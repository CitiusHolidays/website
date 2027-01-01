import { describe, expect, test } from "bun:test";
import { PUBLIC_DESTINATIONS } from "@/data/publicDestinations";
import { PUBLIC_HOME_SERVICES, PUBLIC_SERVICES } from "@/data/publicServices";
import { kailashAerialTrail } from "@/data/trails/kailashAerial";
import { kailashMansarovarTrail } from "@/data/trails/kailashMansarovar";
import {
  PUBLIC_FACT_SECTIONS,
  type PublicFactSectionId,
  publicFactSheet,
} from "./canonicalPublicFacts";
import { conciergeInstructions, systemPrompt } from "./citiusTravelAssistant";

const JACKET = /jacket/i;
const PASSPORT = /passport/i;
const NOT_ENGLISH_RULE = "Do not answer in English.";
const BOUNDARY_THEN_LANGUAGE =
  /# This question touches a boundary[\s\S]+# This question is not in English/;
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

describe("A place that is not on the site", () => {
  test("is answered like any other, and never turned away", () => {
    expect(systemPrompt).toContain("Answer any travel question about anywhere in the world");
    expect(systemPrompt).toContain("The featured destinations are examples, not a limit.");
    expect(systemPrompt).toContain(
      "Never say or hint that we do not operate in, cover or offer a place."
    );
  });

  test("still gets its answer when the question also touches a price", () => {
    expect(conciergeInstructions(ask("What does a good hotel in Prague cost?"))).toEndWith(
      "Still answer the rest of the question."
    );
  });
});

describe("What the team needs from a visitor", () => {
  test("never includes a passport, health or payment details", () => {
    expect(section("offices")).toContain("What the team needs");
    expect(section("offices")).not.toMatch(PASSPORT);
    expect(systemPrompt).toContain(
      "Never ask for passport, health or payment details, here or on the Contact page."
    );
  });
});

describe("The size of a group", () => {
  test("is given as on the page of each programme", () => {
    for (const { quickFacts, title } of [kailashMansarovarTrail, kailashAerialTrail]) {
      const line = section("pilgrimages")
        .split("\n")
        .find((candidate) => candidate.startsWith(`${title} (`));
      expect(line).toContain(`Group size ${quickFacts.groupSize}.`);
    }
  });
});

describe("What a programme includes", () => {
  test("is given word for word as on its page", () => {
    for (const [type, trail] of [
      ["overland", kailashMansarovarTrail],
      ["aerial", kailashAerialTrail],
    ] as const) {
      expect(section("pilgrimages")).toContain(
        `For the ${type} programme, included: ${trail.details.inclusions.join("; ")}.`
      );
    }
  });
});

describe("The down jacket for the overland yatra", () => {
  test("is something to pack, and neither the page nor the Concierge says it is included", () => {
    const { inclusions } = kailashMansarovarTrail.details;
    expect(inclusions).toContain("Pure vegetarian meals throughout the yatra");
    expect(inclusions.join("\n")).not.toMatch(JACKET);
    const lines = systemPrompt.split("\n").filter((line) => JACKET.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("For the overland programme, packing: Warm layers");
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

  test("look at the question, not at the old answers above it", () => {
    const older = {
      id: "0",
      parts: [{ text: "The price is fixed.", type: "text" }],
      role: "assistant",
    };
    expect(conciergeInstructions([older, ...ask("And Goa?")])).toBe(systemPrompt);
  });

  test("end with the language when the question is not in Latin letters", () => {
    for (const question of [
      "अक्टूबर में परिवार के साथ कहाँ जाएँ?",
      "অক্টোবরে পরিবার নিয়ে কোথায় যাব?",
      "அக்டோபரில் குடும்பத்துடன் எங்கே செல்லலாம்?",
      "Dubai के लिए कौन सा महीना अच्छा रहेगा?",
    ]) {
      expect(conciergeInstructions(ask(question))).toEndWith(NOT_ENGLISH_RULE);
    }
    expect(conciergeInstructions(ask("वीज़ा guarantee और पासपोर्ट के बारे में बताइए"))).toMatch(
      BOUNDARY_THEN_LANGUAGE
    );
  });

  test("say nothing of the language for a question in English", () => {
    expect(conciergeInstructions(ask("Is a यात्रा to Goa good in October?"))).toBe(systemPrompt);
    expect(
      conciergeInstructions([...ask("अक्टूबर में कहाँ जाएँ?"), ...ask("And when is Goa best?")])
    ).toBe(systemPrompt);
    expect(conciergeInstructions(ask("2027?"))).toBe(systemPrompt);
  });

  test("stay short enough for a quick first word", () => {
    expect(systemPrompt.length).toBeLessThan(14_000);
  });
});
