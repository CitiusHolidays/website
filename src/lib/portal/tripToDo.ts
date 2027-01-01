import {
  type Departure,
  dueWords,
  endingWhy,
  listedNeeds,
  passportDatePeople,
  personName,
  plural,
  shortDay,
  type TripCase,
  type TripNeed,
  type TripReader,
  tripCount,
  tripThing,
} from "./tripNeeds";

/**
 * To do: for each trip what needs this person, in order and by when, and what can wait. The order is `TRIP_CASES`; the
 * sentence and the button of every case are here and nowhere else.
 */

interface Say {
  /** What the button says. It opens `thing`. */
  button: string;
  /** Opens something else than the line on the trip page does. */
  thing?: string;
  title: string;
  /** One sentence: what is wrong and what to do. */
  why: string;
}
export interface ToDoLine extends Say {
  count: number;
  /** "Today", "2 days late" or "By 23 Jan", where the steps of a trip have different days. Or blank. */
  day: string;
  key: string;
  thing: string;
}
export interface TripToDo {
  /** When all of it is due: a day to come, `today` for today or late, `none` without a day, or `mixed`. */
  due: string;
  /** How many of `toSortOut` are due today or late. */
  dueToday: number;
  /** The first day something is due, when that is still to come. */
  firstDay: string;
  /** At least one thing is past its day. */
  late: boolean;
  /** What has time, goes on by itself, or is with somebody else. */
  later: ToDoLine[];
  /** What needs this person, whatever its day. */
  today: ToDoLine[];
  /** How many people and things there are to sort out. */
  toSortOut: number;
  trip: Departure;
}

interface About {
  need: TripNeed;
  trip: Departure;
}
/** "Asha Rao has no room", or "3 people have no room". */
function have({ need: { count } }: About, names: readonly string[], what: string) {
  const all = names.map(personName);
  return all.length > 0 && all.length === count
    ? `${all.join(" and ")} ${count === 1 ? "has" : "have"} ${what}`
    : `${plural(count, "person has", "people have")} ${what}`;
}
const see = (count: number, one: string, many: string) =>
  count === 1 ? `See the ${one}` : `See the ${plural(count, one, many)}`;
const seePeople = (count: number) => see(count, "person", "people");
/** For what goes on by itself. */
const NOTHING_TO_DO = "You do not have to do anything.";

const missingDates = (title: string) => (about: About) => ({
  button: about.trip.canSetDates ? "Add the dates" : "See the dates",
  title,
  why: about.trip.canSetDates
    ? "Nothing else can be planned without them. Add them."
    : `${about.trip.operationsOwnerName || "The Operations Head"} adds them. ${NOTHING_TO_DO}`,
});

const SAY = {
  childrenToSettle: ({ need: { count, text } }) => ({
    button: see(count, "child", "children"),
    title: text,
    why: "Choose who looks after them on the trip, and note that a parent agreed.",
  }),
  datesMissing: missingDates("The travel dates are missing"),
  driveMissing: () => ({
    button: "See the passports",
    title: "Waiting for Google Drive",
    why: "Passports can be added once an Admin connects it in Settings.",
  }),
  filesFailed: ({ need: { count } }) => ({
    button: see(count, "file", "files"),
    title: `${plural(count, "passport file")} could not be read`,
    why: `Open ${count === 1 ? "it" : "each one"} and try again, or take it off.`,
  }),
  jobCardNumber: ({ need: { text } }) => ({
    button: "See the trip details",
    title: text,
    why: "If all of them travel, change the number on the Job Card.",
  }),
  newDatesMissing: missingDates("The new travel dates are missing"),
  nobodyYet: ({ need: { text }, trip }) =>
    text === "Waiting for its passports"
      ? {
          button: "Add passports",
          title: text,
          why: "Drop them all at once. The people are added when their passports are read.",
        }
      : {
          button: "Bring in a sheet",
          thing: tripThing("sheets", trip),
          title: text,
          why: "Bring in a sheet with the people, or add them by hand on the trip.",
        },
  noDetails: (about) => ({
    button: seePeople(about.need.count),
    title: have(about, about.trip.withoutPassport, "no passport details"),
    why: `Ask ${about.need.count === 1 ? "this person" : "them"} for their passport.`,
  }),
  noHotel: () => ({
    button: "Add the hotel",
    title: "No hotel yet",
    why: "People get their rooms once the hotel is there. Add it.",
  }),
  noPicture: ({ need: { count } }) => ({
    button: count === 1 ? "Add the picture" : "Add pictures",
    title: `${plural(count, "person has", "people have")} no passport picture`,
    why: "Their details are typed in already. Add pictures when they arrive.",
  }),
  noRoom: (about) => ({
    button: about.need.count === 1 ? "Give a room" : "Give them rooms",
    title: have(about, about.trip.withoutRoom, "no room"),
    why: `Put ${about.need.count === 1 ? "this person" : "them"} in a room.`,
  }),
  noTicket: ({ need: { count, mark } }) => ({
    button: seePeople(count),
    title: `${plural(count, "person has", "people have")} no ticket yet`,
    why:
      mark === "other" ? `Ticketing books them. ${NOTHING_TO_DO}` : "Book and add their tickets.",
  }),
  noTourManager: ({ need: { mark } }) => ({
    button: mark === "other" ? "See the tour manager" : "Choose a tour manager",
    title: "No tour manager yet",
    why:
      mark === "other"
        ? `The Operations Head chooses one. ${NOTHING_TO_DO}`
        : "Choose who leads this trip.",
  }),
  passportDatesWrong: ({ need: { count, text } }) => ({
    button: count === 1 ? "Check the dates" : `Check the ${plural(count, "date")}`,
    title: text,
    why: `${count === 1 ? "The passport ends" : "These passports end"} before the day of issue, or ended more than twenty years ago. Look at the passport and correct it.`,
  }),
  passportsDoubtful: ({ need: { count } }) => ({
    button: count === 1 ? "Look at it" : `Look at the ${count}`,
    title: `${plural(count, "passport")} could not be placed`,
    why: `The reading was not sure about ${count === 1 ? "it" : "them"}. Look and say whose ${count === 1 ? "it is" : "they are"}.`,
  }),
  passportsEnding: ({ need: { count, text }, trip }) => ({
    button: seePeople(count),
    title: text,
    why: endingWhy(passportDatePeople(trip).ending, count),
  }),
  passportsReading: ({ need: { text } }) => ({
    button: "See how far it is",
    title: `${text} passports`,
    why: `This goes on automatically. ${NOTHING_TO_DO}`,
  }),
  passportsToCome: ({ need: { text } }) => ({
    button: "See the passports",
    title: text,
    why: "The Job Card says more people than are on the trip. Ask for the passports of the others.",
  }),
  roomsToFill: () => ({
    button: "Fill the rooms",
    title: "The rooms can be filled now",
    why: "Everybody gets a bed with one press, and you can change it after.",
  }),
  sharedRoom: ({ need: { count } }) => ({
    button: "Look at the rooms",
    title: `${plural(count, "person shares", "people share")} a room with somebody else`,
    why: "Nothing says that they belong together. Check that it is right.",
  }),
  sheetComing: ({ need: { text } }) => ({
    button: "See the sheet",
    title: text,
    why: `This goes on automatically. ${NOTHING_TO_DO}`,
  }),
  sheetStopped: ({ need: { text } }) => ({
    button: "Choose the sheet again",
    title: text,
    why: "The others are not on the trip yet. Choose the same sheet again and it goes on.",
  }),
  toCompare: ({ need: { text } }) => ({
    button: "Start comparing",
    title: text,
    why: "Compare each one with its picture.",
  }),
  toCorrect: ({ need: { count, text } }) => ({
    button: see(count, "passport", "passports"),
    title: text,
    why: `Somebody found a mistake in ${count === 1 ? "it" : "them"}. Put it right.`,
  }),
  visasNotBack: ({ need: { mark, text } }) => ({
    button: "See the visas",
    title: text,
    why:
      mark === "act"
        ? "They should be here by now. Ask where they are."
        : `They are applied for. ${NOTHING_TO_DO}`,
  }),
  visasRefused: ({ need: { text } }) => ({
    button: "See the visas",
    title: text,
    why: "Ask the visa desk what can still be done.",
  }),
  visasToAsk: ({ need: { text } }) => ({
    button: "See the visas",
    title: text,
    why: "Apply for them, then mark them as applied.",
  }),
} satisfies Record<TripCase, (about: About) => Say>;

const lineOf = (need: TripNeed, trip: Departure, day = ""): ToDoLine[] =>
  need.case
    ? [
        {
          count: need.count,
          day,
          key: need.case,
          thing: need.thing,
          ...SAY[need.case]({ need, trip }),
        },
      ]
    : [];

/** What one departing group needs, for somebody who works on it. */
export function tripToDo(trip: Departure, reader: TripReader, today: string): TripToDo {
  const needs = listedNeeds(trip, reader, today);
  const acts = needs.filter(({ mark }) => mark === "act");
  const isNow = (need: TripNeed) => need.due !== null && need.due <= today;
  const days = new Set(acts.map((need) => (isNow(need) ? "today" : (need.due ?? "none"))));
  const [due = "none"] = days;
  const dayOf = (need: TripNeed) => {
    const words = days.size > 1 ? dueWords(need, today) : "";
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  const [firstDay = ""] = acts.flatMap((need) => need.due ?? []).sort();
  return {
    due: days.size > 1 ? "mixed" : due,
    dueToday: acts.filter(isNow).reduce((sum, { count }) => sum + count, 0),
    firstDay: firstDay > today ? firstDay : "",
    late: acts.some(({ late }) => late),
    later: needs.filter(({ mark }) => mark !== "act").flatMap((need) => lineOf(need, trip)),
    today: acts.flatMap((need) => lineOf(need, trip, dayOf(need))),
    toSortOut: acts.reduce((sum, { count }) => sum + count, 0),
    trip,
  };
}

const needsYou = ({ today }: TripToDo) => today.length > 0;

/**
 * Every trip that has not left: those that need somebody first, and the one that leaves first on top.
 * Somebody who may only look has no list.
 */
export function toDoList(
  trips: readonly Departure[],
  reader: TripReader,
  today: string
): TripToDo[] {
  if (!reader.canEdit) {
    return [];
  }
  const seen = new Set<string>();
  return trips
    .filter(({ daysToGo }) => daysToGo === null || daysToGo > 0)
    .sort((left, right) => (left.startDate ?? "9").localeCompare(right.startDate ?? "9"))
    .map((trip) => {
      const toDo = tripToDo(trip, reader, today);
      // What is about the whole trip comes with each of its groups, and is said once.
      const later = toDo.later.filter(({ key, thing }) => {
        const isAgain = key === "jobCardNumber" && seen.has(thing);
        seen.add(thing);
        return !isAgain;
      });
      return { ...toDo, later };
    })
    .sort((left, right) => Number(needsYou(right)) - Number(needsYou(left)));
}

/** How many trips need somebody, for the number beside To do. */
export const tripsWaiting = (list: readonly TripToDo[]) => list.filter(needsYou).length;

/** "3 trips need you", and "1 trip in 2 groups needs you". `withLate` adds how many are late. */
export function headline(list: readonly TripToDo[], reader: TripReader, withLate = false) {
  if (!reader.canEdit) {
    return "Trips";
  }
  const waiting = list.filter(needsYou);
  if (waiting.length === 0) {
    return "Nothing needs you";
  }
  const trips = waiting.map(({ trip }) => trip);
  const isOne = new Set(trips.map(({ jobCardId }) => jobCardId)).size === 1;
  const late = waiting.filter((one) => one.late).length;
  return `${tripCount(trips)} ${isOne ? "needs" : "need"} you${withLate && late > 0 ? `, ${late} late` : ""}`;
}

function leaves({ daysToGo }: Departure) {
  if (daysToGo === null) {
    return "No dates yet";
  }
  return daysToGo === 1 ? "Leaves tomorrow" : `Leaves in ${daysToGo} days`;
}

const number = (count: number) => count.toLocaleString("en-IN");

/** "6 to sort out by 23 Jan"; with different days it names today's or the first, and says so. */
function sortOutWords({ due, dueToday, firstDay, toSortOut }: TripToDo) {
  const all = `${number(toSortOut)} to sort out`;
  switch (due) {
    case "none":
      return all;
    case "today":
      return `${all} today`;
    case "mixed":
      if (dueToday > 0) {
        return `${number(dueToday)} to sort out today, ${number(toSortOut - dueToday)} more`;
      }
      return `${all}, the first by ${shortDay(firstDay)}`;
    default:
      return `${all} by ${shortDay(due)}`;
  }
}

/** The heading over the steps. It says "today" only when every one of them is due. */
export function stepsHeading({ due }: TripToDo) {
  if (due === "none" || due === "mixed") {
    return "Do these in this order";
  }
  return `Do these ${due === "today" ? due : `by ${shortDay(due)}`}, in this order`;
}

function stateWords(toDo: TripToDo) {
  const { later, today, trip } = toDo;
  if (trip.counting) {
    return "still counting the people";
  }
  if (today.length > 0) {
    return sortOutWords(toDo);
  }
  if (trip.emptyGroup && later.length === 0) {
    return "nobody is in this group yet";
  }
  return later.length > 0 ? "nothing today" : "nothing to do";
}
/** The small line under a trip: when it leaves, and how much there is to sort out by when. */
export const tripLine = (toDo: TripToDo) => ({
  leaves: leaves(toDo.trip),
  state: stateWords(toDo),
});
