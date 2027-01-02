/** The rest of the CRM says "travel series" or "travel batch" for what these screens call a group. */
const SAID_HERE = new Map([
  [
    "Choose the travel series this external tour manager leads. This Job Card travels in series.",
    "This trip goes in groups, and somebody from outside leads one of them. Choose them on that group.",
  ],
  [
    "This external tour manager is already linked to this Job Card and travel series. Update the existing assignment.",
    "They lead this group already.",
  ],
  ["Choose the travel batch this traveller is in.", "Choose the group this person is in."],
]);

/** A form that is gone holds nothing any more, and cannot be saved again. */
const WHILE_OPEN = / while this form was open, so your change is not saved\b.*$/s;
export const problemAfterLeaving = (said: string) =>
  said.replace(WHILE_OPEN, ", so your change is not saved.");

/**
 * What these forms call a field. A refusal names it as the forms of the other pages do, which save
 * through the same commands.
 */
const FIELDS_HERE = new Map([
  ["Age group", "Adult or child"],
  ["Arriving Early", "Arrives early"],
  ["Biometric Date", "Visa appointment"],
  ["Check-in", "Check in"],
  ["Check-out", "Check out"],
  ["Confirmed Pax", "Number of people"],
  ["Consent evidence or withdrawal note", "How we know"],
  ["Consent note", "Note on the consent"],
  ["Destination", "Where to"],
  ["Domestic Travel Required", "Needs a flight inside India"],
  ["Early check-in", "Early check in"],
  ["Extension of Tour", "Stays longer"],
  ["Food Preference", "Food"],
  ["Full Name", "Surname and given names"],
  ["Gender", "Man or woman"],
  ["Given Name", "Given names"],
  ["Guest cell number", "Phone, with country code"],
  ["Guest email", "Email"],
  ["Guest Type", "Guest type"],
  ["Guests travelling with", "Travelling with"],
  ["Hotel Name", "Hotel"],
  ["Hotel note for travellers", "Note travellers see in the app"],
  ["Late checkout", "Late check out"],
  ["Parent / guardian", "Parent or guardian"],
  ["Parental consent", "Parent's consent received"],
  ["Payment Type", "Who pays"],
  ["Phone number", "Phone"],
  ["Promotional email permission", "Offers by email"],
  ["Reporting Instructions", "Note"],
  ["Special Instructions", "Notes for the hotel"],
  ["Special Requests", "Special requests"],
  ["Travel Date", "Travels on another day"],
  ["Travel End", "Comes back on"],
  ["Travel Hub", "Leaves from"],
  ["Travel in Series", "Group"],
  ["Travel Start", "Leaves on"],
  ["Visa Status", "Visa"],
]);
export const fieldsNamedHere = [...FIELDS_HERE];
const QUOTED = /“([^”]+)”/g;

/** What went wrong, in the words of these screens. */
export const problemWords = (said: string) =>
  SAID_HERE.get(said) ??
  said.replace(QUOTED, (quoted, label: string) => {
    const here = FIELDS_HERE.get(label);
    return here ? `“${here}”` : quoted;
  });
