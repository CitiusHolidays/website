import type { api } from "@convex/_generated/api";
import { DESTINATION_SECTION_KINDS } from "@convex/lib/destinationGuide";
import type { FunctionReturnType } from "convex/server";

export type GuideRow = FunctionReturnType<typeof api.crm.destinationGuides.list>[number];
export type Guide = NonNullable<FunctionReturnType<typeof api.crm.destinationGuides.get>>;
export type TripWithoutPage = FunctionReturnType<
  typeof api.crm.destinationGuides.tripsWithoutPage
>["trips"][number];

export const DESTINATION_PAGES = "/portal/destination-pages";
export const guideHref = (id: string) => `${DESTINATION_PAGES}/${encodeURIComponent(id)}`;

/** How many trips use a page. With `moreTrips` the server stopped counting there. */
export type TripFigures = Pick<GuideRow, "moreTrips" | "tripCount">;

const SMALL_NUMBERS = [
  "no",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
];
const MOST_PLACES = 3;
const PLACES = /[,&]/;
const WORD_START = /(^|[\s(/&-])(\p{L})/gu;

const plural = (count: number, one: string, many = `${one}s`) => (count === 1 ? one : many);
const inWords = (count: number) => SMALL_NUMBERS[count] ?? String(count);
const asSentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "a, b and c" */
export function listed(items: readonly string[]) {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export const tripsLabel = ({ moreTrips, tripCount }: TripFigures) =>
  moreTrips ? `${tripCount} or more trips` : `${tripCount} ${plural(tripCount, "trip")}`;
export const tripsFigure = ({ moreTrips, tripCount }: TripFigures) =>
  moreTrips ? `${tripCount}+` : String(tripCount);

/** The visa part counts as one. */
export const sectionsLabel = ({ draft }: Pick<GuideRow, "draft">) =>
  `${draft.sections.length + (draft.visa ? 1 : 0)} of ${DESTINATION_SECTION_KINDS.length + 1}`;

/** The words a page is suggested by are kept in lower case. */
export const placeNames = (matches: readonly string[]) =>
  matches
    .map((word) => word.replace(WORD_START, (_, before, letter) => before + letter.toUpperCase()))
    .join(", ");

export function foundBy<Row extends Pick<GuideRow, "draft">>(
  guides: readonly Row[],
  search: string
) {
  const wanted = search.trim().toLowerCase();
  return guides.filter(({ draft }) =>
    [draft.title, ...draft.matches].some((name) => name.toLowerCase().includes(wanted))
  );
}

/** "Kochi" of "Kochi, Munnar & Kumarakom, Kerala": enough to tell trips apart in one sentence. */
const firstPlace = (destination: string) => (destination.split(PLACES)[0] ?? "").trim();

/** "Two go to Almaty, one to Singapore and one has no destination yet." */
export function whereTripsGo(trips: readonly Pick<TripWithoutPage, "destination">[]) {
  const places = new Map<string, { count: number; name: string }>();
  for (const { destination } of trips) {
    const name = firstPlace(destination);
    const key = name.toLowerCase();
    const place = places.get(key) ?? { count: 0, name };
    places.set(key, { ...place, count: place.count + 1 });
  }
  const unknown = places.get("")?.count ?? 0;
  places.delete("");
  const named = [...places.values()].sort((a, b) => b.count - a.count);
  const shown = named.slice(0, MOST_PLACES);
  const others = named.slice(MOST_PLACES).reduce((sum, { count }) => sum + count, 0);
  const parts = shown.map(({ count, name }, index) =>
    index === 0
      ? `${inWords(count)} ${plural(count, "goes", "go")} to ${name}`
      : `${inWords(count)} to ${name}`
  );
  if (others > 0) {
    parts.push(`${inWords(others)} elsewhere`);
  }
  if (unknown > 0) {
    parts.push(`${inWords(unknown)} ${plural(unknown, "has", "have")} no destination yet`);
  }
  return `${asSentence(listed(parts))}.`;
}

/** Who still uses a page, for the question before it is removed. Some may be closed to this person. */
export function usedBy({
  moreTrips,
  tripCount,
  trips,
}: TripFigures & { trips: readonly unknown[] }) {
  const hidden = tripCount - trips.length;
  if (trips.length === 0) {
    return `${tripsLabel({ moreTrips, tripCount })} ${plural(tripCount, "uses", "use")} this page, but your login does not open ${plural(tripCount, "its Job Card", "their Job Cards")}. Ask someone who works on ${plural(tripCount, "it", "them")} to choose another page first.`;
  }
  let more = "";
  if (moreTrips) {
    more = " More trips use it than are listed here.";
  } else if (hidden > 0) {
    more = ` ${asSentence(inWords(hidden))} more ${plural(hidden, "trip uses", "trips use")} it that your login does not open.`;
  }
  return `Choose another page for ${plural(tripCount, "this trip", "these trips")} first. Travellers read this one until then.${more}`;
}
