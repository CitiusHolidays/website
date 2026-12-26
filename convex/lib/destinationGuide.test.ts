import { describe, expect, test } from "bun:test";
import { cleanDestinationGuide, guideMatches } from "./destinationGuide";

const guide = {
  intro: " Valleys and lakes. ",
  matches: [" Srinagar", "srinagar", ""],
  sections: [
    { body: " Cash works best ", kind: "money" as const, title: " Money " },
    { body: "", kind: "food" as const, title: "Food" },
    {
      body: "",
      kind: "places" as const,
      places: [
        { mapQuery: "", name: " Dal Lake " },
        { mapQuery: "x", name: "" },
      ],
      title: "Places",
    },
  ],
  title: " Kashmir ",
};

describe("a destination's text", () => {
  test("Is trimmed, and empty sections and places are left out", () => {
    expect(cleanDestinationGuide(guide)).toEqual({
      intro: "Valleys and lakes.",
      matches: ["srinagar"],
      sections: [
        { body: "Cash works best", kind: "money", places: undefined, title: "Money" },
        {
          body: "",
          kind: "places",
          places: [{ mapQuery: "Dal Lake", name: "Dal Lake" }],
          title: "Places",
        },
      ],
      title: "Kashmir",
    });
  });

  test("Needs a name, a title for each section, and each section once", () => {
    const [money] = guide.sections;
    expect(() => cleanDestinationGuide({ ...guide, title: " " })).toThrow("Name the destination");
    expect(() => cleanDestinationGuide({ ...guide, sections: [{ ...money, title: "" }] })).toThrow(
      "title"
    );
    expect(() => cleanDestinationGuide({ ...guide, sections: [money, money] })).toThrow("twice");
  });

  const withRows = (
    kind: "emergencyNumbers" | "money" | "usefulWords",
    rows: { label: string; value: string }[]
  ) => cleanDestinationGuide({ ...guide, sections: [{ body: "", kind, rows, title: "Section" }] });

  test("Keeps pairs of words and of numbers, trimmed, in a section that needs no other text", () => {
    const words = [
      { label: " Thank you ", value: " Shukriya. " },
      { label: " ", value: "" },
    ];
    expect(withRows("usefulWords", words).sections).toEqual([
      {
        body: "",
        kind: "usefulWords",
        rows: [{ label: "Thank you", value: "Shukriya." }],
        title: "Section",
      },
    ]);
    const numbers = ["112", "+94 11 269-1095", "(0194) 245 2690", "+91\u00a0194\u00a02452690"];
    const [saved] = withRows(
      "emergencyNumbers",
      numbers.map((value, index) => ({ label: `Number ${index}`, value }))
    ).sections;
    expect(saved?.rows?.map(({ value }) => value)).toEqual([
      "112",
      "+94 11 269-1095",
      "(0194) 245 2690",
      "+91 194 2452690",
    ]);
    // Only blank pairs is an empty section.
    expect(withRows("usefulWords", [{ label: "", value: " " }]).sections).toEqual([]);
  });

  test("Refuses half a pair, pairs in other sections, too many and too long ones", () => {
    expect(() => withRows("usefulWords", [{ label: "Hello", value: " " }])).toThrow(
      '"Hello" in "Section" needs the local word beside it'
    );
    expect(() => withRows("usefulWords", [{ label: "", value: "Salaam" }])).toThrow("needs a name");
    expect(() => withRows("emergencyNumbers", [{ label: "Police", value: "" }])).toThrow(
      "needs a phone number"
    );
    expect(() => withRows("money", [{ label: "Tip", value: "10%" }])).toThrow("cannot hold pairs");
    const pair = { label: "Hello", value: "Salaam" };
    expect(
      withRows(
        "usefulWords",
        Array.from({ length: 30 }, () => pair)
      ).sections[0]?.rows
    ).toHaveLength(30);
    expect(() =>
      withRows(
        "usefulWords",
        Array.from({ length: 31 }, () => pair)
      )
    ).toThrow("up to 30 pairs");
    expect(() => withRows("usefulWords", [{ ...pair, label: "x".repeat(121) }])).toThrow(
      "longer than 120"
    );
    expect(() => withRows("usefulWords", [{ ...pair, value: "x".repeat(121) }])).toThrow(
      "longer than 120"
    );
  });

  test("Refuses an emergency number a phone cannot call", () => {
    for (const value of ["1", "+ - ()", "112 or 100", "ask the hotel", "011/269", "112#", "१००"]) {
      expect(() => withRows("emergencyNumbers", [{ label: "Police", value }])).toThrow(
        'The number for "Police" cannot be called'
      );
    }
  });

  test("Is suggested for a destination that names it as a whole word", () => {
    const { matches, ...rest } = cleanDestinationGuide(guide);
    const content = { ...rest, matches };
    expect(guideMatches(content, "Srinagar & Gulmarg")).toBe(true);
    expect(guideMatches(content, "KASHMIR valley")).toBe(true);
    expect(guideMatches(content, "Srinagara")).toBe(false);
    expect(guideMatches(content, undefined)).toBe(false);
  });
});
