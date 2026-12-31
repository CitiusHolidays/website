// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useId, useState } from "react";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { Checkbox } from "@/components/ui/application-checkbox";
import { PartNotice } from "../../PartNotice";
import { foundPeople, type Group, inThousands, type Person, someNames } from "./announcementWords";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";
const AT_ONCE = 50;

function PersonRow({
  code,
  on,
  onTurn,
  person,
}: {
  code: string;
  on: boolean;
  onTurn: (on: boolean) => void;
  person: Person;
}) {
  return (
    <li>
      <Checkbox
        checked={on}
        className="flex min-h-11 w-full gap-3 px-3.5 text-brand-dark text-sm fine-hover:hover:bg-brand-dark/3 focus-visible:bg-brand-dark/3"
        onCheckedChange={onTurn}
      >
        <span className="min-w-0 flex-1 break-words py-2">{person.fullName}</span>
        {code ? <span className={`shrink-0 ${META}`}>{code}</span> : null}
      </Checkbox>
    </li>
  );
}

/** Everyone travelling, to be found by name or group and ticked. Who dropped out is not here. */
export function ChooseTravellers({
  chosen,
  groups,
  onChange,
  people,
  ticked,
}: {
  /** Those ticked who are still travelling. */
  chosen: readonly Person[];
  groups: readonly Group[];
  onChange: (ticked: ReadonlySet<string>) => void;
  /** Undefined while they are read, an Error when the server refuses. */
  people: Error | readonly Person[] | undefined;
  ticked: ReadonlySet<string>;
}) {
  const [search, setSearch] = useState("");
  const [most, setMost] = useState(AT_ONCE);
  const label = useId();
  if (people instanceof Error) {
    return (
      <PartNotice title="The travellers could not be read">
        Your text stays here. Choose the whole trip or a group, or open the Job Card again.
      </PartNotice>
    );
  }
  if (!people) {
    return <div aria-busy="true" className="h-40 rounded bg-brand-dark/5" />;
  }
  const codes = new Map(groups.map(({ code, id }) => [id, code]));
  const found = foundPeople(people, groups, search);
  const left = ticked.size - chosen.length;
  const turn = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) {
      next.add(id);
    } else {
      next.delete(id);
    }
    onChange(next);
  };
  return (
    <div>
      <p className="mb-1.5 font-medium text-brand-dark text-sm" id={label}>
        Travellers
      </p>
      <PortalSearchField
        autoComplete="off"
        label="Find a traveller by name or group"
        onChange={(event) => {
          setSearch(event.target.value);
          setMost(AT_ONCE);
        }}
        onKeyDown={(event) => {
          // Enter here looks for a name; it must not go on to sending.
          if (event.key === "Enter") {
            event.preventDefault();
          }
        }}
        placeholder="Name or group"
        value={search}
      />
      <section
        aria-labelledby={label}
        className="mt-2 max-h-72 overflow-y-auto overscroll-contain rounded-[var(--portal-control-radius)] border border-brand-border"
      >
        <ul className="divide-y divide-brand-border">
          {found.slice(0, most).map((person) => (
            <PersonRow
              code={codes.get(person.travelBatchId ?? "") ?? ""}
              key={person.travellerId}
              on={ticked.has(person.travellerId)}
              onTurn={(on) => turn(person.travellerId, on)}
              person={person}
            />
          ))}
        </ul>
        {found.length > most ? (
          <button
            className="portal-quiet-btn m-1 pointer-coarse:min-h-11"
            onClick={() => setMost(most + AT_ONCE)}
            type="button"
          >
            Show more of {inThousands(found.length)}
          </button>
        ) : null}
        {found.length === 0 ? (
          <p className="px-3.5 py-3 text-brand-muted text-sm" role="status">
            {people.length === 0
              ? "Nobody is travelling on this trip yet."
              : "Nobody travelling has this name or group."}
          </p>
        ) : null}
      </section>
      {chosen.length > 0 ? (
        <div className="mt-2 flex items-start justify-between gap-x-4">
          <p className={`min-w-0 text-pretty break-words py-1.5 ${META}`}>
            <span className="font-medium text-brand-dark">
              {inThousands(chosen.length)} chosen:
            </span>{" "}
            {someNames(chosen)}
          </p>
          <button
            className="portal-quiet-btn mr-0! pointer-coarse:min-h-11"
            onClick={() => onChange(new Set())}
            type="button"
          >
            Clear
          </button>
        </div>
      ) : null}
      {left > 0 ? (
        <div className="mt-2">
          <PartNotice
            title={`${inThousands(left)} you ticked no longer ${left === 1 ? "travels" : "travel"}`}
            urgent
          >
            {left === 1 ? "They are" : "They are all"} off the list and will not get this.
          </PartNotice>
        </div>
      ) : null}
    </div>
  );
}
