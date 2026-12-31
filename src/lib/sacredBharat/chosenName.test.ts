import { describe, expect, test } from "bun:test";
import { checkChosenName } from "./chosenName";

const problemOf = (name: string) => checkChosenName(name).problem;

describe("Chosen leaderboard names", () => {
  test("Tidies spaces and accepts names in any script", () => {
    expect(checkChosenName("  Asha \n\t  Rao ")).toEqual({ name: "Asha Rao", problem: null });
    const names =
      "Yatri 108|Yatri 2027|R.K. Narayan|R.Kumar|Dr. Rao|D'Souza|Mary-Jane|Om (Pune)|आशा राव|க. ராஜா|മലയാളം ന്‍|José Ñandú|Tom & Priya|Dot|Dotty Comer|Mr. Indra|S.Inamdar|A. Innes|Asha St. John|Dr. Rao|Dr.Rao|St.John|Smt.Lakshmi|J.R.D. Tata|Md. Dev|Dr. Travel|डॉ. राव|डॉ.राव|श्री.राव|Rao Jr.|Asha (Dotty)|Asha at Home|Kr. Dev|Sri. Sri. Dev".split(
        "|"
      );
    expect(names.map((name) => [name, problemOf(name)])).toEqual(names.map((name) => [name, null]));
  });

  test("Refuses addresses, links and phone numbers, also when disguised", () => {
    const refused =
      "asha@example.com|＠asha|asha at gmail|asha dot com|www.asha|https://x.y|asha.com|asha . com|asha.co.in|yatra.travel.in|bit.ly/a|9876543210|+91 98765 43210|98-76-54|९८७६५४३२१०|Call 9 8 7 6 5 4|mytrip.travel|cheap.tours|asha.dev|asha.blog|asha . blog|asha. travel|yatra.photography|t.me|asha (at) gmail (dot) com|asha(at)mytrip(dot)travel|asha [dot] dev|asha dot dev|asha-dot-dev|asha_dot_travel|mytrip (.) dev|asha at mytrip dot tours|यात्रा.भारत".split(
        "|"
      );
    expect(refused.map((name) => [name, problemOf(name)])).toEqual(
      refused.map((name) => [name, "contact_details"])
    );
  });

  test("Refuses names that are too long, too short or not names", () => {
    expect(problemOf("a".repeat(30))).toBeNull();
    expect(problemOf("a".repeat(31))).toBe("too_long");
    expect(problemOf("")).toBe("too_short");
    expect(problemOf("   ")).toBe("too_short");
    expect(problemOf("A")).toBe("too_short");
    expect(problemOf("123")).toBe("too_short");
    expect(problemOf("<b>Asha</b>")).toBe("invalid_characters");
    expect(problemOf("Asha\u202Eoar")).toBe("invalid_characters");
    expect(problemOf("Asha\u200Bx")).toBe("invalid_characters");
  });
});
