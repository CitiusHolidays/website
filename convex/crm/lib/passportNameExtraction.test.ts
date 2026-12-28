import { describe, expect, test } from "bun:test";
import {
  checkPassportName,
  extractPassportName,
  mrzCheckDigit,
  PASSPORT_FULL_NAME_MAX_LENGTH,
  passportFullName,
} from "./passportNameExtraction";

// All fixtures are synthetic: the ICAO 9303 specimen ("Utopia", ANNA MARIA ERIKSSON) and
// constructed Indian-style records with made-up names, numbers and dates.
const ICAO_SPECIMEN = [
  "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
].join("\n");

const EIGHT_CHARS = /(.{8})/g;
const ELEVEN_CHARS = /(.{11})/g;

function pad(value: string, length: number) {
  return (value + "<".repeat(length)).slice(0, length);
}

/** Builds a synthetic TD3 MRZ with correct check digits. */
function td3({
  birth = "900101",
  documentNumber = "Z1234567",
  expiry = "330101",
  name,
  state = "IND",
}: {
  birth?: string;
  documentNumber?: string;
  expiry?: string;
  name: string;
  state?: string;
}) {
  const lineOne = pad(`P<${state}${name}`, 44);
  const doc = pad(documentNumber, 9);
  const optional = pad("", 14);
  const docField = `${doc}${mrzCheckDigit(doc)}`;
  const birthField = `${birth}${mrzCheckDigit(birth)}`;
  const expiryField = `${expiry}${mrzCheckDigit(expiry)}`;
  const optionalField = `${optional}${mrzCheckDigit(optional)}`;
  const composite = mrzCheckDigit(`${docField}${birthField}${expiryField}${optionalField}`);
  const lineTwo = `${docField}${state}${birthField}M${expiryField}${optionalField}${composite}`;
  return { lineOne, lineTwo };
}

function mrzText(name: string) {
  const { lineOne, lineTwo } = td3({ name });
  return `${lineOne}\n${lineTwo}`;
}

const INDIAN_VISUAL = [
  "भारत गणराज्य REPUBLIC OF INDIA",
  "प्रकार / Type   कोड / Country Code   पासपोर्ट न. / Passport No.",
  "P   IND   Z1234567",
  "उपनाम / Surname",
  "VERMA",
  "दिया गया नाम / Given Name(s)",
  "ASHA KIRAN",
  "राष्ट्रीयता / Nationality   लिंग / Sex   जन्मतिथि / Date of Birth",
  "INDIAN   F   01/01/1990",
].join("\n");

function warningsOf(result: ReturnType<typeof extractPassportName>) {
  return result.ok ? result.warnings : [];
}

describe("MRZ check digits", () => {
  test("match the ICAO 9303 specimen", () => {
    expect(mrzCheckDigit("L898902C3")).toBe(6);
    expect(mrzCheckDigit("740812")).toBe(2);
    expect(mrzCheckDigit("120415")).toBe(9);
    expect(mrzCheckDigit("ZE184226B<<<<<")).toBe(1);
  });
});

describe("extractPassportName from the MRZ", () => {
  test("reads the ICAO specimen with valid check digits", () => {
    expect(extractPassportName(ICAO_SPECIMEN)).toEqual({
      givenNames: "ANNA MARIA",
      mrzChecksumValid: true,
      ok: true,
      possiblyTruncated: false,
      source: "mrz",
      surname: "ERIKSSON",
      warnings: [],
    });
  });

  test("reads a constructed Indian-style MRZ", () => {
    expect(extractPassportName(mrzText("VERMA<<ASHA<KIRAN"))).toMatchObject({
      givenNames: "ASHA KIRAN",
      mrzChecksumValid: true,
      source: "mrz",
      surname: "VERMA",
    });
  });

  test("returns only name fields, never document number, dates, nationality or sex", () => {
    const result = extractPassportName(`${INDIAN_VISUAL}\n${mrzText("VERMA<<ASHA<KIRAN")}`);
    expect(Object.keys(result).sort()).toEqual([
      "givenNames",
      "mrzChecksumValid",
      "ok",
      "possiblyTruncated",
      "source",
      "surname",
      "warnings",
    ]);
    const serialized = JSON.stringify(result);
    for (const forbidden of ["Z1234567", "900101", "330101", "IND", "INDIAN", "<"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  test("tolerates spaces, lowercase, filler lookalikes and surrounding text", () => {
    const { lineOne, lineTwo } = td3({ name: "VERMA<<ASHA<KIRAN" });
    const mangledOne = lineOne
      .toLowerCase()
      .replace("<<", "«‹")
      .replace("<<<<", "((((")
      .replace(EIGHT_CHARS, "$1 ");
    const text = `Some header noise\n${mangledOne}\n  ${lineTwo.replace(ELEVEN_CHARS, "$1 ")}\nfooter`;
    expect(extractPassportName(text)).toMatchObject({
      givenNames: "ASHA KIRAN",
      mrzChecksumValid: true,
      surname: "VERMA",
    });
  });

  test("restores trailing filler that OCR read as K", () => {
    const { lineOne, lineTwo } = td3({ name: "ERIKSSON<<ANNA<MARIA" });
    const mangled = `${lineOne.slice(0, 30)}<K<<KK<KKK<<<K`;
    expect(extractPassportName(`${mangled}\n${lineTwo}`)).toMatchObject({
      givenNames: "ANNA MARIA",
      surname: "ERIKSSON",
    });
  });

  test("keeps a real trailing K at the end of a name", () => {
    expect(extractPassportName(mrzText("NAIK<<DEEPAK"))).toMatchObject({
      givenNames: "DEEPAK",
      surname: "NAIK",
    });
  });

  test("reads O/0 and I/1 confusions in numeric fields without failing the checksum", () => {
    const { lineOne, lineTwo } = td3({ birth: "900101", expiry: "330101", name: "VERMA<<ASHA" });
    const mangledTwo = `${lineTwo.slice(0, 13)}9OO1O1${lineTwo.slice(19, 21)}33OI0I${lineTwo.slice(27)}`;
    expect(extractPassportName(`${lineOne}\n${mangledTwo}`)).toMatchObject({
      mrzChecksumValid: true,
      surname: "VERMA",
    });
  });

  test("reads digit lookalikes in the name field as letters", () => {
    const { lineOne, lineTwo } = td3({ name: "B0SE<<SAM1R" });
    expect(extractPassportName(`${lineOne}\n${lineTwo}`)).toMatchObject({
      givenNames: "SAMIR",
      surname: "BOSE",
    });
  });

  test("flags a checksum failure without hiding the name", () => {
    const { lineOne, lineTwo } = td3({ name: "VERMA<<ASHA" });
    const corrupted = `${lineTwo.slice(0, 3)}9${lineTwo.slice(4)}`;
    const result = extractPassportName(`${lineOne}\n${corrupted}`);
    expect(result).toMatchObject({ mrzChecksumValid: false, ok: true, surname: "VERMA" });
    expect(warningsOf(result)).toContain("checksum_failed");
  });

  test("flags a missing second MRZ line", () => {
    const { lineOne } = td3({ name: "VERMA<<ASHA" });
    const result = extractPassportName(lineOne);
    expect(result).toMatchObject({ mrzChecksumValid: false, surname: "VERMA" });
    expect(warningsOf(result)).toEqual(["checksum_failed", "mrz_second_line_unreadable"]);
  });

  test("splits both MRZ lines when OCR joins them", () => {
    const { lineOne, lineTwo } = td3({ name: "VERMA<<ASHA" });
    expect(extractPassportName(`${lineOne}${lineTwo}`)).toMatchObject({
      givenNames: "ASHA",
      mrzChecksumValid: true,
      surname: "VERMA",
    });
  });

  test("reads a single-name holder with no surname", () => {
    expect(extractPassportName(mrzText("<<ASHA"))).toMatchObject({
      givenNames: "ASHA",
      surname: "",
    });
  });

  test("rejects degenerate all-filler, all-zero, and invalid-date line two checksums", () => {
    const { lineOne } = td3({ name: "VERMA<<ASHA" });
    const fillerDates = td3({
      birth: "000000",
      documentNumber: "Z1234567",
      expiry: "000000",
      name: "VERMA<<ASHA",
    });
    const zeroDoc = td3({
      birth: "900101",
      documentNumber: "000000000",
      expiry: "330101",
      name: "VERMA<<ASHA",
    });
    const fillerDoc = td3({
      birth: "900101",
      documentNumber: "<<<<<<<<<",
      expiry: "330101",
      name: "VERMA<<ASHA",
    });
    const fillerCheckDigit = `${fillerDates.lineTwo.slice(0, 9)}<${fillerDates.lineTwo.slice(10)}`;
    const invalidMonth = td3({
      birth: "901301",
      documentNumber: "Z1234567",
      expiry: "330101",
      name: "VERMA<<ASHA",
    });
    for (const lineTwo of [
      "<".repeat(44),
      "0".repeat(44),
      `${"0".repeat(9)}${"<".repeat(35)}`,
      fillerDates.lineTwo,
      zeroDoc.lineTwo,
      fillerDoc.lineTwo,
      fillerCheckDigit,
      invalidMonth.lineTwo,
    ]) {
      const result = extractPassportName(`${lineOne}\n${lineTwo}`);
      expect(result).toMatchObject({
        givenNames: "ASHA",
        mrzChecksumValid: false,
        ok: true,
        surname: "VERMA",
      });
      expect(warningsOf(result)).toContain("checksum_failed");
    }
  });

  test("ignores a line two whose document number starts with P", () => {
    const { lineTwo } = td3({ documentNumber: "P1234567", name: "VERMA<<ASHA" });
    expect(extractPassportName(`unrelated\n${lineTwo}`)).toEqual({
      failure: "no_name_found",
      ok: false,
    });
  });
});

describe("truncated MRZ names", () => {
  const longName = "SUBRAMANIAMVENKATARAMAN<<ANANTHAKRISHNAN";
  const printed = [
    "Surname",
    "SUBRAMANIAMVENKATARAMAN",
    "Given Name(s)",
    "ANANTHAKRISHNAN IYER",
  ].join("\n");

  test("flags a full-length name field ending in a letter", () => {
    const result = extractPassportName(mrzText(longName));
    expect(result).toMatchObject({ possiblyTruncated: true, source: "mrz" });
    expect(warningsOf(result)).toContain("possibly_truncated");
  });

  test("prefers a printed name that continues the cut MRZ name", () => {
    const result = extractPassportName(`${printed}\n${mrzText(longName)}`);
    expect(result).toMatchObject({
      givenNames: "ANANTHAKRISHNAN IYER",
      possiblyTruncated: false,
      source: "mrz+visual",
      surname: "SUBRAMANIAMVENKATARAMAN",
    });
    expect(warningsOf(result)).toEqual(["completed_from_visual_zone"]);
  });

  test("keeps the truncation flag when the printed name disagrees", () => {
    const other = printed.replace("ANANTHAKRISHNAN IYER", "GOPAL");
    const result = extractPassportName(`${other}\n${mrzText(longName)}`);
    expect(result).toMatchObject({ possiblyTruncated: true, source: "mrz" });
    expect(warningsOf(result)).toEqual(["mrz_visual_mismatch", "possibly_truncated"]);
  });

  test("does not overwrite an empty surname on a truncated single-name MRZ", () => {
    const longSingleName = "<<CHANDRASEKHARAVENKATARAMANSUBRAHMANYA";
    const visual = [
      "उपनाम / Surname",
      "दिया गया नाम / Given Name(s)",
      "CHANDRASEKHARAVENKATARAMANSUBRAHMANYAM",
    ].join("\n");
    const result = extractPassportName(`${visual}\n${mrzText(longSingleName)}`);
    expect(result).toMatchObject({
      givenNames: "CHANDRASEKHARAVENKATARAMANSUBRAHMANYAM",
      possiblyTruncated: false,
      source: "mrz+visual",
      surname: "",
    });
    expect(warningsOf(result)).toEqual(["completed_from_visual_zone"]);

    // Even if visual OCR contains an unexpected surname, empty MRZ surname is never treated as a prefix.
    const conflictingVisual = [
      "Surname",
      "UNEXPECTED",
      "Given Name(s)",
      "CHANDRASEKHARAVENKATARAMANSUBRAHMANYAM",
    ].join("\n");
    const conflict = extractPassportName(`${conflictingVisual}\n${mrzText(longSingleName)}`);
    expect(conflict).toMatchObject({
      possiblyTruncated: true,
      source: "mrz",
      surname: "",
    });
    expect(warningsOf(conflict)).toEqual(["mrz_visual_mismatch", "possibly_truncated"]);
  });
});

describe("visual zone", () => {
  test("cross-checks the MRZ against Indian bilingual labels", () => {
    expect(extractPassportName(`${INDIAN_VISUAL}\n${mrzText("VERMA<<ASHA<KIRAN")}`)).toMatchObject({
      givenNames: "ASHA KIRAN",
      source: "mrz+visual",
      surname: "VERMA",
      warnings: [],
    });
  });

  test("reads label and value on the same line", () => {
    expect(extractPassportName("Surname: VERMA\nGiven Names: ASHA KIRAN")).toMatchObject({
      givenNames: "ASHA KIRAN",
      mrzChecksumValid: false,
      source: "visual",
      surname: "VERMA",
      warnings: ["no_machine_readable_zone"],
    });
  });

  test("warns when the printed name and the MRZ disagree", () => {
    const result = extractPassportName(
      `${INDIAN_VISUAL.replace("ASHA KIRAN", "NISHA")}\n${mrzText("VERMA<<ASHA<KIRAN")}`
    );
    expect(result).toMatchObject({ givenNames: "ASHA KIRAN", source: "mrz" });
    expect(warningsOf(result)).toEqual(["mrz_visual_mismatch"]);
  });

  test("skips label lines and non-Latin text when looking for the value", () => {
    const text = "उपनाम / Surname\nउपनाम\nVERMA\nदिया गया नाम / Given Name(s)\nASHA";
    expect(extractPassportName(text)).toMatchObject({ givenNames: "ASHA", surname: "VERMA" });
  });

  test("stops at adjacent field labels instead of borrowing the next field on single-name passports", () => {
    expect(extractPassportName("Surname\nGiven names\nASHA")).toMatchObject({
      givenNames: "ASHA",
      ok: true,
      source: "visual",
      surname: "",
      warnings: ["no_machine_readable_zone"],
    });
    expect(extractPassportName("Given names\nSurname\nVERMA")).toMatchObject({
      givenNames: "",
      ok: true,
      source: "visual",
      surname: "VERMA",
      warnings: ["no_machine_readable_zone"],
    });
    expect(
      extractPassportName("उपनाम / Surname\nदिया गया नाम / Given Name(s)\nASHA")
    ).toMatchObject({
      givenNames: "ASHA",
      ok: true,
      source: "visual",
      surname: "",
    });
    expect(extractPassportName(`Surname\nGiven names\nASHA\n${mrzText("<<ASHA")}`)).toMatchObject({
      givenNames: "ASHA",
      mrzChecksumValid: true,
      ok: true,
      source: "mrz+visual",
      surname: "",
      warnings: [],
    });
  });
});

describe("no name", () => {
  test("fails with no_name_found for empty or unrelated text", () => {
    for (const text of ["", "   ", "Boarding pass\nGate 12\nSeat 4C", "<<<<<<<<"]) {
      expect(extractPassportName(text)).toEqual({ failure: "no_name_found", ok: false });
    }
  });
});

describe("final name check", () => {
  test("refuses an MRZ name with a digit the lookalike map does not cover", () => {
    expect(extractPassportName(mrzText("VERMA<<R7HIT"))).toEqual({
      failure: "no_name_found",
      ok: false,
    });
  });

  test("refuses a printed name holding a digit or symbol", () => {
    for (const text of [
      "Surname\nVERMA2\nGiven Name(s)\nASHA",
      "Surname\nVERMA\nGiven Name(s)\nASHA#",
    ]) {
      expect(extractPassportName(text)).toEqual({ failure: "no_name_found", ok: false });
    }
  });

  test("keeps hyphens, apostrophes and spaces", () => {
    const result = extractPassportName("Surname\nD'SOUZA-RAO\nGiven Name(s)\nANNA MARIA");
    expect(result).toMatchObject({ givenNames: "ANNA MARIA", ok: true, surname: "D'SOUZA-RAO" });
  });
});

describe("hostile OCR text", () => {
  test("a 1 MB line built to make the MRZ pattern backtrack is read quickly", () => {
    for (const line of [
      "P".repeat(1024 * 1024),
      "P<".repeat(512 * 1024),
      "PA".repeat(512 * 1024),
      `P<IND${"A<".repeat(512 * 1024)}`,
    ]) {
      const started = performance.now();
      expect(extractPassportName(line)).toEqual({ failure: "no_name_found", ok: false });
      expect(performance.now() - started).toBeLessThan(250);
    }
  });

  test("a real MRZ next to a 1 MB noise line is still read", () => {
    const started = performance.now();
    const result = extractPassportName(`${"P".repeat(1024 * 1024)}\n${ICAO_SPECIMEN}`);
    expect(performance.now() - started).toBeLessThan(250);
    expect(result).toMatchObject({ givenNames: "ANNA MARIA", ok: true, surname: "ERIKSSON" });
  });
});

describe("passportFullName", () => {
  test("joins given names then surname, collapsing whitespace", () => {
    expect(passportFullName("  asha   kiran ", "verma")).toBe("ASHA KIRAN VERMA");
    expect(passportFullName("ASHA", "")).toBe("ASHA");
  });
});

describe("checkPassportName", () => {
  test("normalizes a name of letters, spaces, hyphens and apostrophes in any script", () => {
    expect(checkPassportName("  anna   maria ", "d'souza-rao")).toEqual({
      fullName: "ANNA MARIA D'SOUZA-RAO",
      givenNames: "ANNA MARIA",
      ok: true,
      surname: "D'SOUZA-RAO",
    });
    expect(checkPassportName("Zoë", "Müller")).toMatchObject({ ok: true, surname: "MÜLLER" });
    expect(checkPassportName("", "VERMA")).toMatchObject({ fullName: "VERMA", ok: true });
  });

  test("refuses document numbers, dates, MRZ text, contact details and markup", () => {
    for (const [given, surname] of [
      ["Z1234567", "VERMA"],
      ["ASHA", "900101"],
      ["P<INDVERMA<<ASHA", "VERMA"],
      ["ASHA", "asha@passport-name-scan.test"],
      ["ASHA", "https://passport-name-scan.test"],
      ["<b>ASHA</b>", "VERMA"],
      ["-", "VERMA"],
      ["ASHA", "' '"],
    ]) {
      expect(checkPassportName(given, surname)).toEqual({ ok: false, reason: "invalid_name" });
    }
  });

  test("accepts combining marks, so Devanagari and decomposed Latin names are names", () => {
    // Devanagari vowel signs and the virama are combining marks, not letters.
    expect(checkPassportName("आशा", "वर्मा")).toMatchObject({ ok: true, surname: "वर्मा" });
    // A decomposed "é" (e + U+0301) is stored precomposed, like the typed one.
    const decomposed = checkPassportName("Rene\u0301e", "Le\u0301ger");
    expect(decomposed).toMatchObject({ givenNames: "RENÉE", ok: true, surname: "LÉGER" });
    expect(decomposed).toEqual(checkPassportName("Renée", "Léger"));
  });

  test("requires a name and caps its length", () => {
    expect(checkPassportName("  ", "")).toEqual({ ok: false, reason: "name_required" });
    const long = "A".repeat(PASSPORT_FULL_NAME_MAX_LENGTH);
    expect(checkPassportName(long, "B")).toEqual({ ok: false, reason: "name_too_long" });
  });
});
