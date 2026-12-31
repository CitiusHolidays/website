// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { ReactNode } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import type { AccessChange } from "./TripAccessForm";
import type { TripAccessRead } from "./useTripAccess";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";

/** Every button on screen that takes a trip away or gives it back, by what it changes. */
const accessIds = ({ open, taken }: TripAccessRead) =>
  new Set<string>([...open.map(({ tripId }) => tripId), ...taken.map(({ holdId }) => holdId)]);

/** The button of the row that a change made: "Give back" after taking away, and the other way round. */
export function newAccessButton(before: TripAccessRead, now: TripAccessRead) {
  const known = accessIds(before);
  const made = [...accessIds(now)].find((id) => !known.has(id));
  const buttons = document.querySelectorAll<HTMLElement>("[data-trip-access]");
  return [...buttons].find(({ dataset }) => dataset.tripAccess === made) ?? null;
}

/** The quiet button at the end of a person's row. */
export function AccessButton({
  children,
  id,
  name,
  onPress,
}: {
  children: string;
  /** The trip or the record it changes, by which the focus finds it (`accessButton`). */
  id: string;
  name: string;
  onPress: () => void;
}) {
  return (
    <button
      aria-label={`${children}: ${name}`}
      className="portal-quiet-btn ml-2 pointer-coarse:min-h-11 shrink-0"
      data-trip-access={id}
      onClick={onPress}
      type="button"
    >
      {children}
    </button>
  );
}

function Group({ children, line, title }: { children: ReactNode; line: string; title: string }) {
  return (
    <section className="border-brand-border border-t pt-3 pb-1">
      <h3 className="font-medium text-brand-dark text-sm">{title}</h3>
      <p className={`mt-0.5 text-pretty ${META}`}>{line}</p>
      <ul className="mt-1 divide-y divide-brand-border">{children}</ul>
    </section>
  );
}

function Person({ action, name, words }: { action: ReactNode; name: string; words: string }) {
  return (
    <li className="flex min-h-12 items-center py-0.5 text-sm">
      <span className="min-w-0 flex-1 py-1.5">
        <span className="block break-words font-medium text-brand-dark">{name}</span>
        <span className={`block text-pretty break-words ${META}`}>{words}</span>
      </span>
      {action}
    </li>
  );
}

/** Who can open the trip without a traveller's invite, and from whom staff took it. */
export function TripAccessGroups({
  access: { canChange, open, taken },
  onChange,
}: {
  access: TripAccessRead;
  onChange: (change: AccessChange) => void;
}) {
  const letIn = open.filter(({ travellerId }) => travellerId === null);
  return (
    <>
      {letIn.length > 0 ? (
        <Group line="Sales opened this trip to them" title="Can also open the trip">
          {letIn.map((person) => (
            <Person
              action={
                canChange ? (
                  <AccessButton
                    id={person.tripId}
                    name={person.name}
                    onPress={() => onChange({ kind: "take", person })}
                  >
                    Take access away
                  </AccessButton>
                ) : null
              }
              key={person.tripId}
              name={person.name}
              words={`${person.role === "organizer" ? "Organiser" : "Traveller"}, since ${formatDisplayDate(person.since)}`}
            />
          ))}
        </Group>
      ) : null}
      {taken.length > 0 ? (
        <Group
          line="A new invite does not let them in until you give it back"
          title="Access taken away"
        >
          {taken.map((person) => (
            <Person
              action={
                canChange ? (
                  <AccessButton
                    id={person.holdId}
                    name={person.name}
                    onPress={() => onChange({ kind: "give", person })}
                  >
                    Give back
                  </AccessButton>
                ) : null
              }
              key={person.holdId}
              name={person.wrongPerson ? `Somebody else, as ${person.name}` : person.name}
              words={`${person.by}, ${formatDisplayDate(person.takenAt)}${person.reason ? `: ${person.reason}` : ""}`}
            />
          ))}
        </Group>
      ) : null}
    </>
  );
}
