/**
 * What a reader of outside text may do with junk. A reader that is in none of these lists has to say
 * "nothing": null, undefined, false, an empty text, or an answer without a value in it. That is what
 * a new reader should do, and then it needs no entry. See docs/BAD_INPUT.md.
 */

interface Reasons {
  readonly [reader: string]: string;
}
type Value = number | string | null;
interface Given {
  readonly [reader: string]: readonly (
    | Value
    | Readonly<Record<string, Value>>
    | readonly string[]
  )[];
}
interface Faults {
  readonly [reader: string]: { junk: readonly string[]; why: string };
}

/** Hands the text on, only tidier: something after it judges it, or a person reads it. */
export const TIDIES: Reasons = {
  cleanChangeNote: "a note people read; its length is checked",
  cleanPassportField: "a passport field staff check by eye",
  cleanPlanTitle: "a title people read; its length is checked",
  normalizeContact: "a key for comparing two contacts, never shown or saved",
  normalizeEmail: "a key for looking up an address",
  normalizeFieldPassportOpenId: "an id the app makes up; its form is checked",
  normalizeImportedDate: "a date it cannot read stays as typed, and the import shows it to staff",
  normalizeInboundOptional: "a note from the website form",
  normalizeInviteCode: "a key for looking up an invite; isStrongInviteCode judges it",
  normalizeMimeType: "a key for the list of allowed types",
  normalizeNamePart: "a name staff check by eye",
  normalizeParentalConsentNote: "a note people read",
  normalizePassportNumber: "a key for comparing two passport numbers",
  normalizePersonName: "a key for comparing two names",
  normalizeTravellerGender: "a word it does not know is shown as typed",
  parseDriveFolderId: "an id of Google's; any long enough word can be one",
};

/** Answers its usual value for anything it does not know. */
export const HAS_A_DEFAULT: Reasons = {
  normalizeFoodPreference: "Veg",
  normalizePaymentType: "Company Paid",
  normalizeRoomType: "Twin",
  readPortalSidebarForm: "the panel",
};

/** Asks something else about the text than "is this a value?", so words like "TBA" may pass. */
export const ASKS_SOMETHING_ELSE: Reasons = {
  isPortalNavItemActive: "compares two addresses of the app's own",
  isSafePublicWebHref: "any words are an address within the site; it refuses scripts",
};

/** Refuses with an error of the language, which its caller expects. */
export const THROWS: Reasons = {
  parseCashfreeJson: "SyntaxError",
};

/** Readers that need more than the text: what else to give them. */
export const OTHER_ARGUMENTS: Given = {
  extractPassportDetails: ["2026-12-21"],
  isAllowedAttachmentMimeType: [["application/pdf", "image/"]],
  isExactAttachmentSize: [100],
  isInDateRange: [{ from: "2026-12-01", to: "2026-12-31" }],
  isMagicLinkFor: ["guest@example.invalid"],
  isOperationStalled: [0, 0],
  isPortalNavItemActive: ["/portal/queries"],
  isQueryCalendarOpen: ["month"],
  readCashfreeLink: [{ amountMinor: 100, linkId: "cit_1" }],
  readField: ["name"],
  readText: ["name"],
};

/**
 * Old readers that take junk for a value, looked at one by one, with the junk they take. The list may
 * only get shorter: mend the reader and take it out.
 */
export const TAKES_JUNK: Faults = {
  extractPassportDetails: {
    junk: ["a line of a passport with only zeros"],
    why: "answers it with the warning that the number is uncertain, and staff check it",
  },
  isIsoDate: { junk: ["the 31st of February"], why: "looks at the form only" },
  isPhoneNumber: {
    junk: ["the 31st of February"],
    why: "any 7 to 15 digits with dashes are a phone number, on purpose",
  },
  parseDateOnly: { junk: ["the 31st of February"], why: "rolls over to 3 March" },
  parsePortalDateOnly: { junk: ["the 31st of February"], why: "rolls over to 3 March" },
  parseRowDate: {
    junk: [
      "a line of a passport with only zeros",
      "the 31st of February",
      "the 31st of February, in words",
    ],
    why: "rolls over to 3 March; used to sort and filter rows the server sent",
  },
};
