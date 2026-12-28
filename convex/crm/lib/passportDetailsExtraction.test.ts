import { describe, expect, test } from "bun:test";
import { extractPassportDetails } from "./passportDetailsExtraction";
import type { PassportDetailField, PassportFields } from "./passportFields";

// Synthetic data only: the ICAO 9303 specimen ("Utopia", ANNA MARIA ERIKSSON) and generated
// passports with made-up numbers, dates and places.
const TODAY = "2026-12-26";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<";

/** ICAO 9303 part 3, 4.9: written here from the standard, apart from the code under test. */
function icaoCheckDigit(text: string) {
  let sum = 0;
  for (const [index, char] of [...text].entries()) {
    const value = char === "<" ? 0 : Number.parseInt(char, 36);
    sum += value * [7, 3, 1][index % 3];
  }
  return String(sum % 10);
}

interface Passport {
  dateOfBirth: string;
  expiryDate: string;
  givenNames: string;
  issueDate: string;
  nationality: string;
  number: string;
  placeOfBirth: string;
  placeOfIssue: string;
  sex: string;
  surname: string;
}

const PASSPORT: Passport = {
  dateOfBirth: "1990-01-01",
  expiryDate: "2033-01-01",
  givenNames: "ANNA MARIA",
  issueDate: "2023-01-02",
  nationality: "IND",
  number: "Z1234567",
  placeOfBirth: "JAIPUR, RAJASTHAN",
  placeOfIssue: "JAIPUR",
  sex: "F",
  surname: "ERIKSSON",
};

const yymmdd = (iso: string) => iso.slice(2).replaceAll("-", "");
const printed = (iso: string) => iso.split("-").reverse().join("/");

function mrzLines(passport: Passport) {
  const lineOne = `P<${passport.nationality}${passport.surname}<<${passport.givenNames.replaceAll(" ", "<")}`;
  const number = passport.number.padEnd(9, "<");
  const birth = yymmdd(passport.dateOfBirth);
  const expiry = yymmdd(passport.expiryDate);
  const numberPart = number + icaoCheckDigit(number);
  const birthPart = birth + icaoCheckDigit(birth);
  const tail = `${expiry}${icaoCheckDigit(expiry)}${"<".repeat(14)}0`;
  const composite = icaoCheckDigit(numberPart + birthPart + tail);
  return [
    lineOne.padEnd(44, "<").slice(0, 44),
    `${numberPart}${passport.nationality}${birthPart}${passport.sex.replace("X", "<")}${tail}${composite}`,
  ] as const;
}

type Layout = (passport: Passport) => string[];

/** The ways OCR lays out one Indian data page. */
const LAYOUTS = {
  columns: (p) => [
    "भारत गणराज्य / REPUBLIC OF INDIA",
    "टाइप / Type   राष्ट्र कोड / Country Code   पासपोर्ट न. / Passport No.",
    `P   IND   ${p.number}`,
    "उपनाम / Surname",
    p.surname,
    "दिया गया नाम / Given Name(s)",
    p.givenNames,
    "राष्ट्रीयता / Nationality   लिंग / Sex   जन्मतिथि / Date of Birth",
    `भारतीय / INDIAN   ${p.sex}   ${printed(p.dateOfBirth)}`,
    "जन्म स्थान / Place of Birth",
    p.placeOfBirth,
    "जारी करने का स्थान / Place of Issue",
    p.placeOfIssue,
    "जारी करने की तिथि / Date of Issue   समाप्ति की तिथि / Date of Expiry",
    `${printed(p.issueDate)}   ${printed(p.expiryDate)}`,
  ],
  labelsFirst: (p) => [
    "REPUBLIC OF INDIA",
    "Passport No.",
    p.number,
    "Surname",
    "Given Name(s)",
    p.surname,
    p.givenNames,
    "Nationality",
    "Sex",
    "Date of Birth",
    "INDIAN",
    p.sex,
    printed(p.dateOfBirth),
    "Place of Birth",
    "Place of Issue",
    p.placeOfBirth,
    p.placeOfIssue,
    "Date of Issue",
    "Date of Expiry",
    printed(p.issueDate),
    printed(p.expiryDate),
  ],
  oneLine: (p) => [
    `Passport No. ${p.number}`,
    `Surname: ${p.surname}`,
    `Given Name(s): ${p.givenNames}`,
    `Nationality: INDIAN Sex: ${p.sex} Date of Birth: ${printed(p.dateOfBirth)}`,
    `Place of Birth: ${p.placeOfBirth}`,
    `Place of Issue: ${p.placeOfIssue}`,
    `Date of Issue: ${printed(p.issueDate)} Date of Expiry: ${printed(p.expiryDate)}`,
  ],
  oneValueALine: (p) => [
    "उपनाम / Surname",
    p.surname,
    "दिया गया नाम / Given Name(s)",
    p.givenNames,
    "राष्ट्रीयता / Nationality",
    "INDIAN",
    "लिंग / Sex",
    p.sex,
    "जन्मतिथि / Date of Birth",
    printed(p.dateOfBirth),
    "पासपोर्ट न. / Passport No.",
    p.number,
    "जन्म स्थान / Place of Birth",
    p.placeOfBirth,
    "जारी करने का स्थान / Place of Issue",
    p.placeOfIssue,
    "जारी करने की तिथि / Date of Issue",
    printed(p.issueDate),
    "समाप्ति की तिथि / Date of Expiry",
    printed(p.expiryDate),
  ],
} satisfies Record<string, Layout>;

const page = (passport: Passport, layout: Layout = LAYOUTS.columns) =>
  [...layout(passport), ...mrzLines(passport)].join("\n");
const read = (text: string) => extractPassportDetails(text, TODAY);

function expectedFields({ givenNames: _given, surname: _surname, ...fields }: Passport) {
  return fields;
}

/** Fields whose returned value is not the passport's. */
function wrongFields(fields: PassportFields, passport: Passport) {
  // SAFETY: PassportFields is keyed by PassportDetailField only.
  return (Object.keys(fields) as PassportDetailField[]).filter(
    (field) => fields[field] !== passport[field]
  );
}

/** A seeded generator (Lehmer), so a failing case can be run again. */
function randomFrom(seed: number) {
  let state = (seed * 7919 + 1) % 2_147_483_647;
  const next = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  const integer = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  const pick = <T>(values: readonly T[]) => values[integer(0, values.length - 1)];
  return { integer, pick };
}

const PLACES = [
  "JAIPUR",
  "NEW DELHI",
  "KOZHIKODE",
  "NAVI MUMBAI, MAHARASHTRA",
  "ST. THOMAS MOUNT, TAMIL NADU",
  "SOUTH 24 PARGANAS, WEST BENGAL",
  "JAMMU & KASHMIR",
  "Y.S.R. KADAPA",
  "LAKHIMPUR-KHERI",
];
const NAMES = ["ERIKSSON", "SPECIMEN", "UTOPIAN", "VERMA", "NAIK"];
const GIVEN = ["ANNA MARIA", "ASHA", "M", "KIRAN X", "DEEPAK"];

/** A made-up Indian passport whose dates follow the Indian validity rule. */
function randomPassport(seed: number): Passport {
  const { integer, pick } = randomFrom(seed);
  const day = (...parts: [year: number, month: number, date: number]) =>
    new Date(Date.UTC(...parts)).toISOString().slice(0, 10);
  const issueYear = integer(2012, 2025);
  const [month, date] = [integer(0, 11), integer(1, 28)];
  const minor = integer(0, 3) === 0;
  const birthYear = minor ? issueYear - integer(1, 14) : issueYear - integer(19, 90);
  return {
    dateOfBirth: day(birthYear, integer(0, 11), integer(1, 28)),
    expiryDate: day(issueYear + (minor ? 5 : 10), month, date - 1),
    givenNames: pick(GIVEN),
    issueDate: day(issueYear, month, date),
    nationality: "IND",
    number: `${pick([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"])}${integer(1_000_000, 9_999_999)}`,
    placeOfBirth: pick(PLACES),
    placeOfIssue: pick(PLACES),
    sex: pick(["F", "M", "X"]),
    surname: pick(NAMES),
  };
}

const replaceAt = (text: string, index: number, char: string) =>
  text.slice(0, index) + char + text.slice(index + 1);

describe("a clean Indian data page", () => {
  for (const [name, layout] of Object.entries(LAYOUTS)) {
    test(`reads every field exactly: ${name}`, () => {
      expect(read(page(PASSPORT, layout))).toEqual({
        fields: expectedFields(PASSPORT),
        fieldsRead: [
          "number",
          "nationality",
          "dateOfBirth",
          "sex",
          "placeOfBirth",
          "placeOfIssue",
          "issueDate",
          "expiryDate",
        ],
        warnings: [],
      });
    });
  }

  test("reads 2,000 generated passports exactly, in every layout", () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const passport = randomPassport(seed);
      for (const [name, layout] of Object.entries(LAYOUTS)) {
        expect({ name, seed, ...read(page(passport, layout)).fields }).toEqual({
          name,
          seed,
          ...expectedFields(passport),
        });
      }
    }
  });
});

describe("a misread character", () => {
  test("anywhere on line two never gives a wrong value, whatever it was misread as", () => {
    for (const passport of [PASSPORT, randomPassport(7), randomPassport(21)]) {
      const lines = page(passport).split("\n");
      const two = lines.at(-1) ?? "";
      for (let index = 0; index < two.length; index += 1) {
        for (const char of ALPHABET) {
          const { fields } = read([...lines.slice(0, -1), replaceAt(two, index, char)].join("\n"));
          expect({ char, index, wrong: wrongFields(fields, passport) }).toEqual({
            char,
            index,
            wrong: [],
          });
        }
      }
    }
  });

  test("in a checked field or its digit makes that field absent and leaves the others", () => {
    const lines = page(PASSPORT).split("\n");
    const two = lines.at(-1) ?? "";
    const spans: [PassportDetailField, number, number][] = [
      ["number", 0, 9],
      ["nationality", 10, 12],
      ["dateOfBirth", 13, 19],
      ["sex", 20, 20],
      ["expiryDate", 21, 27],
    ];
    for (const [field, from, to] of spans) {
      for (let index = from; index <= to; index += 1) {
        for (const char of ALPHABET.replace(two[index], "")) {
          const text = [...lines.slice(0, -1), replaceAt(two, index, char)].join("\n");
          expect({ char, field, index, value: read(text).fields[field] }).toEqual({
            char,
            field,
            index,
            value: undefined,
          });
        }
      }
    }
    const badBirth = replaceAt(two, 14, "8");
    expect(read([...lines.slice(0, -1), badBirth].join("\n")).fields).toMatchObject({
      expiryDate: "2033-01-01",
      number: "Z1234567",
    });
  });

  test("in the composite digit leaves the nationality and sex, which have no digit of their own, absent", () => {
    const lines = page(PASSPORT).split("\n");
    const two = lines.at(-1) ?? "";
    const wrongComposite = replaceAt(two, 43, two[43] === "1" ? "2" : "1");
    const { fields } = read([...lines.slice(0, -1), wrongComposite].join("\n"));
    expect(fields.nationality).toBeUndefined();
    expect(fields.sex).toBeUndefined();
    expect(fields).toMatchObject({ dateOfBirth: "1990-01-01", number: "Z1234567" });
  });

  test("lost or added on line two, with no labels to help, never shifts a wrong value in", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const passport = randomPassport(seed);
      const [one, two] = mrzLines(passport);
      for (let index = 0; index < 28; index += 1) {
        const lost = two.slice(0, index) + two.slice(index + 1);
        const added = two.slice(0, index) + two[index] + two.slice(index);
        for (const line of [lost, added]) {
          const { fields, warnings } = read(`${one}\n${line}`);
          const silent = wrongFields(fields, passport).filter(
            (field) => !warnings.some((warning) => warning.startsWith(field))
          );
          expect({ index, line, silent }).toEqual({ index, line, silent: [] });
        }
      }
    }
  });

  test("anywhere on line one never gives a wrong value", () => {
    const lines = page(PASSPORT).split("\n");
    const one = lines.at(-2) ?? "";
    for (let index = 0; index < one.length; index += 1) {
      for (const char of ALPHABET) {
        const text = [...lines.slice(0, -2), replaceAt(one, index, char), lines.at(-1)].join("\n");
        expect({ char, index, wrong: wrongFields(read(text).fields, PASSPORT) }).toEqual({
          char,
          index,
          wrong: [],
        });
      }
    }
  });

  test("in a printed date, number or sex never gives a wrong value without a warning", () => {
    for (const layout of Object.values(LAYOUTS)) {
      const lines = page(PASSPORT, layout).split("\n");
      const printedValues = [PASSPORT.number, "02/01/2023", "01/01/2033", "01/01/1990"];
      for (const [row, line] of lines.slice(0, -2).entries()) {
        for (const value of printedValues) {
          const at = line.indexOf(value);
          for (let index = at; at >= 0 && index < at + value.length; index += 1) {
            for (const char of `${ALPHABET}/ `) {
              const text = lines.with(row, replaceAt(line, index, char)).join("\n");
              const { fields, warnings } = read(text);
              const silent = wrongFields(fields, PASSPORT).filter(
                (field) => !warnings.some((warning) => warning.startsWith(field))
              );
              expect({ char, index, line, silent }).toEqual({ char, index, line, silent: [] });
            }
          }
        }
      }
    }
  });

  test("several at once never give a wrong checked value without a warning", () => {
    for (let seed = 1; seed <= 6000; seed += 1) {
      const passport = randomPassport(seed);
      const { integer, pick } = randomFrom(seed * 31);
      const layout = pick(Object.values(LAYOUTS));
      const lines = page(passport, layout).split("\n");
      let two = lines.at(-1) ?? "";
      for (let hits = integer(2, 5); hits > 0; hits -= 1) {
        two = replaceAt(two, integer(0, 43), pick([...ALPHABET]));
      }
      const { fields, warnings } = read([...lines.slice(0, -1), two].join("\n"));
      const silent = wrongFields(fields, passport).filter(
        (field) => !warnings.some((warning) => warning.startsWith(field))
      );
      expect({ seed, silent }).toEqual({ seed, silent: [] });
    }
  });
});

describe("what one source alone supports", () => {
  test("the ICAO specimen's machine-readable lines give its published values", () => {
    const specimen = [
      "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
    ].join("\n");
    expect(read(specimen)).toEqual({
      fields: {
        dateOfBirth: "1974-08-12",
        expiryDate: "2012-04-15",
        nationality: "UTO",
        number: "L898902C3",
        sex: "F",
      },
      fieldsRead: ["number", "nationality", "dateOfBirth", "sex", "expiryDate"],
      warnings: ["number_unconfirmed", "sex_unconfirmed"],
    });
  });

  test("printed labels alone give the issue date and places, and nothing a check digit covers", () => {
    expect(read(LAYOUTS.columns(PASSPORT).join("\n"))).toEqual({
      fields: {
        issueDate: "2023-01-02",
        placeOfBirth: "JAIPUR, RAJASTHAN",
        placeOfIssue: "JAIPUR",
      },
      fieldsRead: ["placeOfBirth", "placeOfIssue", "issueDate"],
      warnings: ["issueDate_unconfirmed"],
    });
  });

  test("an issue date the Indian validity rule does not explain is read with a warning", () => {
    const short = { ...PASSPORT, expiryDate: "2024-01-01" };
    expect(read(page(short))).toMatchObject({
      fields: { issueDate: "2023-01-02" },
      warnings: ["issueDate_unconfirmed"],
    });
    // An adult's passport is never valid for five years, so 3 read for 8 is noticed.
    const adultFiveYears = { ...PASSPORT, expiryDate: "2033-01-01", issueDate: "2028-01-02" };
    expect(extractPassportDetails(page(adultFiveYears), "2029-01-01").warnings).toEqual([
      "issueDate_unconfirmed",
    ]);
  });
});

describe("dates", () => {
  test("a birth year that fits two centuries is settled by the printed date, or warned about", () => {
    const child = {
      ...PASSPORT,
      dateOfBirth: "2015-06-05",
      expiryDate: "2028-01-01",
    };
    expect(read(page(child))).toMatchObject({
      fields: { dateOfBirth: "2015-06-05" },
      warnings: [],
    });
    expect(read(mrzLines(child).join("\n"))).toMatchObject({
      fields: { dateOfBirth: "2015-06-05" },
      warnings: ["number_unconfirmed", "dateOfBirth_century", "sex_unconfirmed"],
    });
    const elder = { ...PASSPORT, dateOfBirth: "1915-06-05" };
    expect(read(page(elder)).fields.dateOfBirth).toBe("1915-06-05");
  });

  test("a birth in the future, a day that does not exist and a far expiry are absent", () => {
    const tomorrow = mrzLines({ ...PASSPORT, dateOfBirth: "2026-12-27" }).join("\n");
    expect(read(tomorrow).fields.dateOfBirth).toBe("1926-12-27");
    const noSuchDay = mrzLines({ ...PASSPORT, dateOfBirth: "1990-02-30" }).join("\n");
    expect(read(noSuchDay).fields.dateOfBirth).toBeUndefined();
    const farExpiry = mrzLines({ ...PASSPORT, expiryDate: "2060-01-01" }).join("\n");
    expect(read(farExpiry).fields.expiryDate).toBeUndefined();
    const printedNoSuchDay = page(PASSPORT).replace("02/01/2023", "31/02/2023");
    expect(read(printedNoSuchDay).fields.issueDate).toBeUndefined();
  });

  test("one date for two labels belongs to neither", () => {
    const expired = { ...PASSPORT, expiryDate: "2022-01-01", issueDate: "2012-01-02" };
    const labels = LAYOUTS.columns(expired).join("\n");
    expect(read(labels.replace("02/01/2012   ", "")).fields.issueDate).toBeUndefined();
  });

  test("an issue date outside the holder's life or the passport's is absent with a warning", () => {
    for (const issueDate of ["1989-12-31", "2033-01-01", "2026-12-27"]) {
      const result = read(page({ ...PASSPORT, issueDate }));
      expect(result.fields.issueDate).toBeUndefined();
      expect(result.warnings).toEqual(["issueDate_mismatch"]);
    }
  });

  test("reads a month printed as a word", () => {
    const text = page(PASSPORT).replace("02/01/2023   01/01/2033", "02 JAN 2023   01 JAN/JAN 2033");
    expect(read(text)).toMatchObject({ fields: { issueDate: "2023-01-02" }, warnings: [] });
  });
});

describe("two sources that disagree", () => {
  test("the check digit keeps the machine-read value when it rejects the printed one", () => {
    const text = page(PASSPORT)
      .replace("P   IND   Z1234567", "P   IND   Z1234587")
      .replace("INDIAN   F   01/01/1990", "INDIAN   F   01/01/1996");
    // Two contradictions are two passports; one is a misread label.
    expect(read(text).warnings).toEqual(["several_passports"]);
    expect(read(page(PASSPORT).replace("Z1234567", "Z1234587"))).toMatchObject({
      fields: { number: "Z1234567" },
      warnings: ["number_mismatch"],
    });
    expect(read(page(PASSPORT).replace("01/01/1990", "01/01/1996"))).toMatchObject({
      fields: { dateOfBirth: "1990-01-01" },
      warnings: ["dateOfBirth_mismatch"],
    });
  });

  test("a letter swap no check digit sees leaves the number absent", () => {
    // P, F and Z weigh the same, so both numbers pass.
    const { fields, warnings } = read(
      page(PASSPORT).replace("P   IND   Z1234567", "P   IND   P1234567")
    );
    expect(fields.number).toBeUndefined();
    expect(warnings).toEqual(["number_mismatch"]);
  });

  test("a printed sex or nationality that differs leaves the field absent", () => {
    const sex = read(page(PASSPORT).replace("INDIAN   F", "INDIAN   M"));
    expect(sex.fields.sex).toBeUndefined();
    expect(sex.warnings).toEqual(["sex_mismatch"]);
    const nationality = read(page({ ...PASSPORT, nationality: "UTO" }));
    expect(nationality.fields.nationality).toBeUndefined();
    expect(nationality.warnings).toContain("nationality_mismatch");
  });
});

describe("more than one passport", () => {
  const other: Passport = {
    ...PASSPORT,
    dateOfBirth: "1985-03-04",
    number: "K7654321",
    placeOfBirth: "PUNE, MAHARASHTRA",
    surname: "SPECIMEN",
  };
  const nothing = { fields: {}, fieldsRead: [], warnings: ["several_passports"] };

  test("in one file is refused whole, however much of each was read", () => {
    const [firstLine] = mrzLines(PASSPORT);
    const [, secondLine] = mrzLines(other);
    for (const text of [
      `${page(PASSPORT)}\n${page(other)}`,
      `${mrzLines(PASSPORT).join("\n")}\n${mrzLines(other).join("\n")}`,
      `${page(PASSPORT)}\n${LAYOUTS.columns(other).join("\n")}`,
      `${firstLine}\nVISA\nSTAMP\nPAGE\n${secondLine}`,
      `${LAYOUTS.columns(PASSPORT).join("\n")}\n${mrzLines(other).join("\n")}`,
    ]) {
      expect(read(text)).toMatchObject(nothing);
    }
  });

  test("the same passport scanned twice is one passport", () => {
    expect(read(`${page(PASSPORT)}\n${page(PASSPORT)}`)).toMatchObject({
      fields: expectedFields(PASSPORT),
      warnings: [],
    });
  });

  test("an old passport's number, date and place on the last page are left alone", () => {
    const lastPage = (label: string) => [
      "पिता / कानूनी अभिभावक का नाम / Name of Father / Legal Guardian",
      "UTO ERIKSSON",
      "पता / Address",
      "1 SPECIMEN ROAD, PUNE",
      label,
      "F7654321  12/03/2008  MUMBAI",
      "फाइल सं. / File No.",
      "JP1234567890123",
    ];
    for (const label of [
      "पुराने पासपोर्ट / Old Passport No. with Date and Place of Issue",
      "Qld Passport No. with Date and Place of Issue",
    ]) {
      const text = [page(PASSPORT), ...lastPage(label)].join("\n");
      expect(read(text)).toMatchObject({ fields: expectedFields(PASSPORT), warnings: [] });
      const noPlaces = page(PASSPORT).replace("Place of Issue\nJAIPUR", "\n");
      expect(read([noPlaces, ...lastPage(label)].join("\n")).fields.placeOfIssue).toBeUndefined();
    }
  });
});

describe("printed places", () => {
  const placeOfBirth = (value: string) =>
    read(page(PASSPORT).replace("JAIPUR, RAJASTHAN", value)).fields.placeOfBirth;

  test("a digit, a lower-case letter or a symbol is a misreading: refused, never corrected", () => {
    for (const value of ["JA1PUR", "DELHl", "JAIPUR*", "24 JAIPUR", "J", "Place ot lssue"]) {
      expect({ placeOfBirth: placeOfBirth(value), value }).toEqual({
        placeOfBirth: undefined,
        value,
      });
    }
  });

  test("one value for two labels belongs to neither: a lost value never borrows the next", () => {
    const { fields } = read(page(PASSPORT).replace("JAIPUR, RAJASTHAN\n", ""));
    expect(fields.placeOfBirth).toBeUndefined();
    expect(fields.placeOfIssue).toBeUndefined();
    expect(fields.issueDate).toBe("2023-01-02");
  });

  test("a value wrapped after its comma is read whole", () => {
    expect(placeOfBirth("NAVI MUMBAI,\nMAHARASHTRA")).toBe("NAVI MUMBAI, MAHARASHTRA");
  });
});

describe("noisy and hostile text", () => {
  test("reads joined lines, spaced characters, filler lookalikes and a lost filler", () => {
    const [one, two] = mrzLines(PASSPORT);
    const labels = LAYOUTS.columns(PASSPORT).join("\n");
    const lostFiller = two.replace("<<<<<", "<<<<");
    for (const mrz of [
      `${one}${two}`,
      `${one}\n${[...two].join(" ")}`,
      `${one}\n${two.replaceAll("<", "«")}`,
      `${one}\n${lostFiller}`,
      `${one}\n.\n${two}`,
    ]) {
      expect(read(`${labels}\n${mrz}`)).toMatchObject({
        fields: expectedFields(PASSPORT),
        warnings: [],
      });
    }
  });

  test("never reads a letter as a digit or a digit as a letter", () => {
    const [one, two] = mrzLines(PASSPORT);
    const labels = LAYOUTS.columns(PASSPORT).join("\n");
    const lettersForDigits = `${two.slice(0, 13)}9OOIOI${two.slice(19)}`;
    expect(read(`${labels}\n${one}\n${lettersForDigits}`).fields.dateOfBirth).toBeUndefined();
  });

  test("empty and unrelated text gives nothing", () => {
    for (const text of ["", "   ", "Boarding pass\nGate 12\nSeat 4C", "<<<<<<<<"]) {
      expect(read(text)).toEqual({ fields: {}, fieldsRead: [], warnings: [] });
    }
  });

  test("text built to make the patterns backtrack is read quickly", () => {
    const size = 1024 * 1024;
    for (const text of [
      "P".repeat(size),
      "P<".repeat(size / 2),
      " ".repeat(size),
      "1/".repeat(size / 2),
      `${"date of ".repeat(20)}\n`.repeat(1600),
      `${"1 / 1 / ".repeat(24)}\n`.repeat(1300),
      `${"Date of Issue 01/01/2020 ".repeat(7)}\n`.repeat(1400),
      "Place of Birth\nA B\n".repeat(13_000),
      `${mrzLines(PASSPORT).join("\n")}\n`.repeat(2800),
    ]) {
      const started = performance.now();
      read(text);
      expect(performance.now() - started).toBeLessThan(1000);
    }
  });
});
