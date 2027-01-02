import { ConvexProviderWithAuth } from "convex/react";
import { createRoot } from "react-dom/client";
import { parseThing } from "@/components/portal/operations/operationsAddress";
import {
  OperationsContext,
  type OperationsState,
} from "@/components/portal/operations/operationsContext";
import { PeopleTable } from "@/components/portal/operations/people/PeopleTable";
import { changePeopleView, tripOfPerson } from "@/components/portal/operations/people/peopleState";
import { ShownThing } from "@/components/portal/operations/ThingPanel";
import { tripReaderOf } from "@/components/portal/operations/tripReader";
import { useTripPeople } from "@/components/portal/operations/useTrip";
import { PortalAccessProvider } from "@/components/portal/PortalAccessContext";
import { PortalConfirmProvider } from "@/components/portal/PortalConfirmDialog";
import { PortalToastProvider } from "@/components/portal/PortalToast";
import type { openOffice } from "./flowOffice";

/**
 * One panel of Operations as one person has it open, on the real functions. Several can be open at the
 * same time, each on its own live connection. Its fields are found on the screen, never named here, so
 * a field that is added to a panel is walked too.
 */
const DEADLINE_MS = 5000;
const FIELDS = "[data-field-key], [role=checkbox]";
const DISPLAY_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const DAY_MS = 86_400_000;
const signedIn = {
  fetchAccessToken: async () => "flow",
  isAuthenticated: true,
  isLoading: false,
};
const useSignedIn = () => signedIn;
const nothing = () => undefined;
const words = (part: Element | null | undefined) => (part?.textContent ?? "").trim();
const pause = () => new Promise((resolve) => setTimeout(resolve, 2));

async function until<Found>(what: string, look: () => Found | null | undefined): Promise<Found> {
  const deadline = performance.now() + DEADLINE_MS;
  let found = look();
  while (!found) {
    if (performance.now() > deadline) {
      throw new Error(`${what} never came. On screen: ${words(document.body).slice(0, 1500)}`);
    }
    // biome-ignore lint/performance/noAwaitInLoops: Waits for the page's own next step.
    await pause();
    found = look();
  }
  return found;
}

/** A box to tick has no key of its own, so its words name it. */
const nameOf = (field: Element) =>
  field.getAttribute("data-field-key") || words(field.closest("label, li"));
const isSelect = (field: Element) => field.getAttribute("data-slot") === "select-trigger";
const isTick = (field: Element) => field.getAttribute("role") === "checkbox";

function shownIn(field: Element) {
  if (isTick(field)) {
    return field.getAttribute("aria-checked") === "true" ? "ticked" : "empty";
  }
  return isSelect(field) || !("value" in field) ? words(field) : String(field.value);
}

/** The day that many days after the one in the field, as a person types it. */
function laterDay(shown: string, days: number) {
  const [, day, month, year] = DISPLAY_DATE.exec(shown) ?? ["", "01", "03", "2027"];
  const next = new Date(Date.parse(`${year}-${month}-${day}T00:00:00Z`) + days * DAY_MS);
  return next.toISOString().slice(0, 10).split("-").reverse().join("/");
}

/** Another value for a field that is typed: the first or the second one. */
function otherText(field: Element, which: number) {
  const shown = shownIn(field);
  if (field.getAttribute("placeholder") === "DD/MM/YYYY") {
    return laterDay(shown, which + 1);
  }
  switch (field.getAttribute("type")) {
    case "email":
      return `someone${which}@citius.test`;
    case "number":
      return String(Number(shown) + which + 1);
    case "tel":
      return `+91980000000${which}`;
    default:
      return `Words ${which} for ${nameOf(field)}`;
  }
}

function typeInto(field: Element, text: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

const optionsOnScreen = () =>
  [...document.querySelectorAll<HTMLElement>('[role="option"]')].filter(
    (option) => !option.closest("[data-closed]")
  );

/** Everybody of a trip in the table of its page. */
function TableOfTrip({ jobCardId }: { jobCardId: string }) {
  const { isComplete, people } = useTripPeople(jobCardId);
  return (
    <PeopleTable
      isWhole={isComplete}
      lines={people.map((person) => ({ person, trip: tripOfPerson(person) }))}
      tableKey={jobCardId}
    />
  );
}

type Live = Awaited<ReturnType<ReturnType<typeof openOffice>["signInLive"]>>;

/** `thing` is the panel's address, such as `children.<trip>`. */
export async function openOperationsPanel({ access, backend }: Live, thing: string) {
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  let isOpen = true;
  let finished = 0;
  const state: OperationsState = {
    back: nothing,
    chooseTrip: nothing,
    close: nothing,
    driveOff: "",
    drops: {
      add: async () => undefined,
      lost: () => [],
      of: () => undefined,
      remove: nothing,
    },
    finish: () => {
      finished += 1;
    },
    isLeft: () => false,
    mine: false,
    more: false,
    open: nothing,
    passportsOff: "",
    reader: tripReaderOf(access, false),
    search: "",
    setMine: nothing,
    setSearch: nothing,
    shown: [],
    thing: parseThing(thing),
    toDo: [],
    today: new Date().toISOString().slice(0, 10),
    trips: undefined,
  };
  root.render(
    <ConvexProviderWithAuth client={backend.client} useAuth={useSignedIn}>
      <PortalAccessProvider access={access}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            <OperationsContext value={state}>
              {state.thing?.kind === "table" ? <TableOfTrip jobCardId={state.thing.trip} /> : null}
              {state.thing && state.thing.kind !== "table" ? (
                <ShownThing thing={state.thing} withClose={false} />
              ) : null}
            </OperationsContext>
          </PortalConfirmProvider>
        </PortalToastProvider>
      </PortalAccessProvider>
    </ConvexProviderWithAuth>
  );
  const fields = () => [...place.querySelectorAll(FIELDS)];
  const fieldNamed = (name: string) => {
    const field = fields().find((one) => nameOf(one) === name);
    if (!field) {
      throw new Error(`The panel has no field ${name}`);
    }
    return field;
  };
  const settled = async () => {
    await pause();
    await backend.whenIdle();
    await pause();
  };
  const openOptions = async (field: Element) => {
    const shown = shownIn(field);
    field.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    await until(`The list of ${nameOf(field)}`, () => optionsOnScreen().length > 0);
    return optionsOnScreen().filter((option) => words(option) !== shown);
  };
  await until(
    "The panel",
    () => fields().length > 0 || place.querySelector(".ops-names, .ops-panel-body, tbody")
  );
  await settled();
  return {
    buttons: () =>
      [...place.querySelectorAll("button")].map(
        (one) => one.getAttribute("aria-label") ?? words(one)
      ),
    /** Gives the field its first or second other value, and answers what it then shows. */
    change: async (name: string, which = 0) => {
      const field = fieldNamed(name);
      const before = shownIn(field);
      if (isTick(field)) {
        // Two open panels name their boxes alike, and a label would press the first one in the page.
        const label = field.closest("label");
        const forBox = label?.htmlFor ?? "";
        label?.removeAttribute("for");
        label?.querySelector("input")?.click();
        label?.setAttribute("for", forBox);
      } else if (isSelect(field)) {
        const others = await openOptions(field);
        // From the end: the first choice is often "nobody", which a panel can fill in again by itself.
        const choice = others.at(-1 - which) ?? others.at(-1);
        // The first list a process opens takes its time before it listens to a press.
        await until("The list closing", () => {
          if (optionsOnScreen().length > 0) {
            choice?.click();
          }
          return optionsOnScreen().length === 0;
        });
      } else {
        typeInto(field, otherText(field, which));
      }
      await until(`${name} changing`, () => shownIn(fieldNamed(name)) !== before);
      return shownIn(fieldNamed(name));
    },
    /** How many other values a person can give this field: at most two are told apart. */
    choicesOf: async (name: string) => {
      const field = fieldNamed(name);
      if (isTick(field)) {
        return 1;
      }
      if (!isSelect(field)) {
        return 2;
      }
      const others = await openOptions(field);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      await until("The list closing", () => optionsOnScreen().length === 0);
      return others.length;
    },
    /** Ticks these people in the table. Every page of a process shares the ticks, as tabs do not. */
    choose: async (ids: readonly string[]) => {
      changePeopleView(state.thing?.trip ?? "", { chosen: new Set(ids) });
      await settled();
    },
    close: () => {
      if (isOpen) {
        isOpen = false;
        root.unmount();
        place.remove();
        backend.close();
      }
    },
    /** Cut off from what the others save, as with a lost connection, until `hear`. */
    cutOff: () => backend.pause(),
    finished: () => finished,
    hear: async () => {
      await backend.resume();
      await settled();
    },
    /** Presses a button by its name and answers the question that comes with the other one, if given. */
    press: async (name: string, answer?: string) => {
      const buttonIn = (part: Element | null, called: string) =>
        [...(part?.querySelectorAll("button") ?? [])].find(
          (one) => !one.disabled && (one.getAttribute("aria-label") ?? words(one)) === called
        );
      const question = () => document.querySelector('[role="alertdialog"]');
      (await until(`The button ${name}`, () => buttonIn(place, name))).click();
      if (answer) {
        const button = await until(
          `The answer ${answer}`,
          () =>
            buttonIn(question(), answer) ??
            question()?.querySelector("[data-testid=portal-confirm-hold]")
        );
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        // What deletes has to be held.
        const held = { bubbles: true, button: 0, isPrimary: true, pointerId: 1 };
        button.dispatchEvent(new PointerEvent("pointerdown", held));
        await until("The question closing", () => !question());
      }
      await settled();
      await settled();
    },
    /** What the panel says went wrong, or an empty text. */
    problem: () => words(place.querySelector('[role="alert"]')),
    /** Presses Save: an empty text when it was saved, and otherwise what the panel says. */
    save: async () => {
      const before = finished;
      const button = place.querySelector<HTMLButtonElement>('button[type="submit"]');
      button?.click();
      const told = () => words(place.querySelector('[role="alert"]'));
      await pause();
      await until("An answer to Save", () => !button?.disabled && (finished > before || told()));
      await settled();
      return finished > before ? "" : told();
    },
    /** Types this very text, such as a day written as DD/MM/YYYY. */
    type: async (name: string, text: string) => {
      typeInto(fieldNamed(name), text);
      await until(`${name} changing`, () => shownIn(fieldNamed(name)) === text);
    },
    /** What every field shows. */
    values: () => Object.fromEntries(fields().map((field) => [nameOf(field), shownIn(field)])),
  };
}
