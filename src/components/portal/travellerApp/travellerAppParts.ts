/** The parts of a trip that its travellers see in the app, in the order the list shows them. */
export const TRAVELLER_APP_PARTS = [
  { id: "day-plan", title: "Day plan" },
  { id: "photo", title: "Photo" },
  { id: "hotels-flights", title: "Hotels and flights" },
  { id: "contacts", title: "Contacts" },
  { id: "announcements", title: "Announcements" },
  { id: "checklist", title: "Checklist" },
  { id: "destination", title: "Destination page" },
  { id: "invites", title: "Invites" },
  { id: "feedback", title: "Feedback" },
] as const;

export type TravellerAppPartId = (typeof TRAVELLER_APP_PARTS)[number]["id"];

/** What the tab shows beside the list when the address names no part. */
export const FIRST_PART: TravellerAppPartId = "day-plan";

export function travellerAppPart(id: string | null) {
  return TRAVELLER_APP_PARTS.find((part) => part.id === id) ?? null;
}
