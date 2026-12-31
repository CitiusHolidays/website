import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatAccountDate } from "./accountPresentation";

const LIST = new Intl.ListFormat("en-IN", { style: "long", type: "conjunction" });

type Mine = NonNullable<FunctionReturnType<typeof api.customerPhoneAgreements.getMine>>;
type Trip = Mine["agreed"][number];

const placeAndDay = ({ destination, startDate }: Trip) =>
  [destination, startDate && formatAccountDate(startDate)].filter(Boolean);

/**
 * "my trip to Baku (14 Feb 2027)", so that a yes always says what it is for. Among `all` the trips on
 * the screen, two to one place on the same day are told apart by their group.
 */
export function tripsInWords(trips: readonly Trip[], all: readonly Trip[] = trips) {
  const names = trips.map((trip) => {
    const key = placeAndDay(trip).join();
    const alike = all.filter((other) => placeAndDay(other).join() === key).length > 1;
    const [first, ...rest] = [...placeAndDay(trip), alike ? trip.groupName : ""].filter(Boolean);
    return first && rest.length > 0 ? `${first} (${rest.join(", ")})` : (first ?? "");
  });
  if (names.some((name) => !name)) {
    return trips.length === 1 ? "my trip" : "my trips";
  }
  return `${trips.length === 1 ? "my trip to" : "my trips to"} ${LIST.format(names)}`;
}
