/**
 * What people, spreadsheets, scanners and other services really put where a value belongs. Each was
 * behind a fault here once. `junk` names nothing: no reader may take it for a value.
 */
export const JUNK_TEXT = {
  "a dash": "-",
  "a line of a passport with only fillers": "<".repeat(44),
  "a line of a passport with only zeros": "0".repeat(44),
  "a word for later": "TBA",
  "an empty cell": "",
  "no-break spaces": "\u00a0\u2007\u202f",
  "not a date": "00-Jan-2031",
  "spaces and a new line": " \t\r\n ",
  "the 31st of February": "2030-02-31",
  "the 31st of February, day first": "31/02/2030",
  "the 31st of February, in words": "31 Feb 2030",
  "words of a program": "undefined",
} as const;

export const NASTY_TEXT = {
  ...JUNK_TEXT,
  "100,000 digits": "9".repeat(100_000),
  "100,000 letters": "A".repeat(100_000),
  "100,000 spaces and a letter": `${" ".repeat(100_000)}x`,
  "a formula": '=HYPERLINK("https://example.invalid","A")',
  "a lone half of an emoji": "\ud83d",
  "a name with a hidden mark": "\u200bRAO\u200b\u00a0MEERA",
  "a number in a sheet's own words": "1.23E+11",
  "a passport number with odd spaces": "X000\u00a00001",
  "a property of every object": "__proto__",
  "digits of another script": "\u0967\u0968\u0969\u096a\u096b",
  "many dashes and digits": "1-".repeat(50_000),
  "many dots and an at sign": `${"a.".repeat(50_000)}@`,
  "percent signs": "%E0%A4%A",
  "two lines": "RAO\nMEERA",
} as const;
