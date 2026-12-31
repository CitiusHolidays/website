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

/** What went wrong, in the words of these screens. */
export const problemWords = (said: string) => SAID_HERE.get(said) ?? said;
