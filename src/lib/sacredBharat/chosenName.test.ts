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

  test("Accepts Indian initials and honorifics, with or without a space after the dot", () => {
    const names =
      "एस.पी. सिंह|एम.एस. धोनी|ए.पी.जे. कलाम|எஸ்.பி. பாலா|எம்.ஜி. ராமச்சந்திரன்|ఎన్.టి. రామారావు|ಎಸ್.ಎಂ. ಕೃಷ್ಣ|এস.ডি. বর্মন|এইচ.এম. বৰা|എം.ടി. നായർ|એમ.કે. ગાંધી|ਐਸ.ਪੀ. ਸਿੰਘ|ଏସ.ପି. ଦାସ|एस. भारती|एस. भारत|Sh. Ramesh|Sk. Abdul|Br. Anand|Thiru. Mani|Tmt. Mani|Kum. Asha".split(
        "|"
      );
    const joined = names
      .filter((name) => name !== "एस. भारत")
      .map((name) => name.replaceAll(". ", "."));
    const all = [...names, ...joined, "ఎన్\u200C.టి. రావు"];
    expect(all.map((name) => [name, problemOf(name)])).toEqual(all.map((name) => [name, null]));
  });

  test("Refuses links with the endings that exist in Indian scripts, and links behind initials", () => {
    const refused =
      "एस.भारत|यात्रा.कॉम|यात्रा.नेट|यात्रा.संगठन|यात्रा.भारतम्|यात्रा . भारत|এস.ভারত|যাত্রা.ভাৰত|যাত্রা.বাংলা|ਯਾਤਰਾ.ਭਾਰਤ|યાત્રા.ભારત|ଯାତ୍ରା.ଭାରତ|யாத்திரை.இந்தியா|యాత్ర.భారత్|ಯಾತ್ರೆ.ಭಾರತ|യാത്ര.ഭാരതം|यात्रा.भा\u200Dरत|एस.यात्रा.dev|यात्रा.dev|एस.पी.यात्रा.भारत|sh.travel|sk.agency|br.dev|thiru.tours|sh.mytrip.travel|sh.com|Sh.Travel|SH.TRAVEL|sh.ramesh|sk.academy|asha.agency".split(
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
