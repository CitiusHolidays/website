"use client";

import { useSyncExternalStore } from "react";
import { dueWords, type TripMark as Mark, type TripItem, tripName } from "@/lib/portal/tripNeeds";
import { lookUp } from "./lookUp";
import { useHeadline, useNothingToShow } from "./OperationsFrame";
import { parseThing, type Thing } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { ThingBeside } from "./ThingPanel";
import { TripMark } from "./TripMark";

const GROUPS = [
  { mark: "act", title: "Needs you" },
  { mark: "todo", title: "When there is time" },
  { mark: "move", title: "Happening automatically" },
  { mark: "other", title: "Waiting for somebody else" },
] as const satisfies readonly { mark: Mark; title: string }[];

/** Panels that carry on with a thing of the list, so its line stays marked. */
const PART_OF = { doubt: "passports", hotel: "rooms" } satisfies Record<string, string>;

/** The line of the list that the open thing belongs to. */
function lineOf(items: readonly TripItem[], shown: Thing | null) {
  const exact = items.find(({ thing }) => thing === shown?.key);
  const kind = shown ? (lookUp(PART_OF, shown.kind) ?? shown.kind) : "";
  return exact ?? items.find(({ thing }) => thing === `${kind}.${shown?.trip}`);
}

const WIDE = "(min-width: 1024px)";
function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
/** From this width To do shows the thing beside its list instead of over it. */
export const useBesideList = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => false
  );

function ListedThing({ current, item }: { current: boolean; item: TripItem }) {
  const { open, today } = useOperations();
  return (
    <li>
      <button
        aria-current={current || undefined}
        className="ops-todo-row"
        onClick={() => open(item.thing)}
        type="button"
      >
        <TripMark mark={item.mark} />
        <span className="min-w-0">
          <span className="ops-todo-text">{item.text}</span>
          <span className="ops-small">
            {tripName(item.trip)},{" "}
            <span className={item.late ? "ops-late" : "whitespace-nowrap"}>
              {dueWords(item, today) || "as soon as you can"}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

export function ToDoView() {
  const { items, thing } = useOperations();
  const nothing = useNothingToShow();
  const title = useHeadline();
  const beside = useBesideList();
  if (nothing) {
    return nothing;
  }
  const shown = thing ?? (beside ? parseThing(items[0]?.thing ?? null) : null);
  const line = lineOf(items, shown);
  return (
    <div className="ops-duo">
      <section aria-label="What there is to do" className="ops-todo-list">
        <h1 className="ops-list-title">{title}</h1>
        {GROUPS.map((group) => {
          const own = items.filter(({ mark }) => mark === group.mark);
          return own.length > 0 ? (
            <section key={group.mark}>
              <h2>
                {group.title}, {own.length}
              </h2>
              <ul>
                {own.map((item) => (
                  <ListedThing
                    current={item === line}
                    item={item}
                    key={`${item.thing}${item.kind}`}
                  />
                ))}
              </ul>
            </section>
          ) : null;
        })}
      </section>
      {beside ? <ThingBeside pressed={thing !== null} thing={shown} /> : null}
    </div>
  );
}
