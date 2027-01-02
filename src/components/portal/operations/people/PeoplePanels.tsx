"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { Input, Select } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import { dayRange, groupName, personName, plural } from "@/lib/portal/tripNeeds";
import { partsInTurn } from "../inTurn";
import { lookUp } from "../lookUp";
import { hasValue, type ManyField, noteManyChange, valuesSeen } from "../manyChange";
import { useOperations } from "../operationsContext";
import { PanelForm, PanelMessage, Progress, useSave } from "../panels/panelParts";
import { useSetVisas, visasSeen } from "../panels/useSetVisas";
import { useAskMany } from "../useAskMany";
import { useStaffId } from "../useStaffId";
import { useTripGroups } from "../useTrip";
import {
  allowedColumns,
  allowedFilters,
  changePeopleView,
  linesOnShow,
  type PersonLine,
  saveColumns,
  shownColumns,
  usePeopleView,
  useSavedColumns,
  useTableLines,
} from "./peopleState";
import {
  asVisaStatus,
  CALL_CHOICES,
  FOOD_CHOICES,
  GUEST_CHOICES,
  PAY_CHOICES,
  ROOM_TYPES,
  VISA_CHOICES,
} from "./peopleWords";

const ANY = { label: "Any", value: "" };
const same = (values: readonly string[]) => values.map((value) => ({ label: value, value }));

export function FiltersPanel({ id }: { id: string }) {
  const { close, reader } = useOperations();
  const view = usePeopleView(id);
  const { isWhole, lines } = useTableLines(id);
  const count = linesOnShow(lines, view).length;
  const set = (name: string) => (value: string) =>
    changePeopleView(id, { filters: { ...view.filters, [name]: value } });
  const hubs = [...new Set(lines.map(({ person }) => person.travelHub).filter(Boolean))].sort();
  return (
    <div className="ops-panel-body">
      <div className="grid gap-4">
        {allowedFilters(reader).map((filter) => (
          <Select
            fieldKey={filter.id}
            key={filter.id}
            label={filter.label}
            onChange={set(filter.id)}
            options={[ANY, ...same(filter.options)]}
            value={view.filters[filter.id] ?? ""}
          />
        ))}
        {hubs.length > 0 ? (
          <Select
            fieldKey="hub"
            label="Leaves from"
            onChange={set("hub")}
            options={[ANY, ...same(hubs)]}
            value={view.filters.hub ?? ""}
          />
        ) : null}
      </div>
      <div className="ops-do">
        <Button onClick={close} type="button" variant="primary">
          {isWhole ? `Show ${plural(count, "person", "people")}` : "Show them"}
        </Button>
        <Button
          onClick={() => changePeopleView(id, { filters: {} })}
          type="button"
          variant="outline"
        >
          Clear all
        </Button>
      </div>
    </div>
  );
}

export function ColumnsPanel({ id }: { id: string }) {
  const { close, reader } = useOperations();
  const saved = useSavedColumns();
  const isOneTrip = id !== "people";
  const all = allowedColumns(reader, isOneTrip).filter((column) => column.id !== "trip");
  const shown = shownColumns(reader, isOneTrip, saved, true).map((column) => column.id);
  const isShown = new Set<string>(shown);
  const change = (column: string, checked: boolean) =>
    saveColumns(checked ? [...shown, column] : shown.filter((one) => one !== column));
  return (
    <div className="ops-panel-body">
      <p className="ops-why">Kept on this computer, for every trip.</p>
      {all.map((column) => (
        <label className="ops-tick" htmlFor={`column-${column.id}`} key={column.id}>
          <Checkbox
            checked={isShown.has(column.id)}
            id={`column-${column.id}`}
            onCheckedChange={(checked) => change(column.id, checked === true)}
          />
          <span>{column.label}</span>
        </label>
      ))}
      <div className="ops-do">
        <Button onClick={close} type="button" variant="primary">
          Done
        </Button>
        <Button onClick={() => saveColumns(null)} type="button" variant="outline">
          Back to normal
        </Button>
      </div>
    </div>
  );
}

const GROUP = { label: "Group", value: "group" };
const CHANGES = [
  { label: "Visa", value: "visa" },
  { label: "Welcome call", value: "call" },
  { label: "Food", value: "food" },
  { label: "Kind of room", value: "room" },
  { label: "Leaves from", value: "hub" },
  { label: "Guest type", value: "guest" },
  { label: "Who pays", value: "pay" },
];
const CHOICES = {
  call: CALL_CHOICES,
  food: same(FOOD_CHOICES),
  guest: same(GUEST_CHOICES),
  pay: same(PAY_CHOICES),
  room: same(ROOM_TYPES),
  visa: VISA_CHOICES,
} satisfies Record<string, readonly { label: string; value: string }[]>;
const NAMED = 4;
/** As many as the server changes in one call. */
const PEOPLE_AT_ONCE = 25;

/** The field each change sets, for the way back. */
const FIELDS = {
  call: "callingStatus",
  food: "foodPreference",
  group: "travelBatchId",
  guest: "guestType",
  pay: "paymentType",
  room: "roomType",
  visa: "visaStatus",
} as const satisfies Record<string, ManyField>;

/** The field that `what` stands for, with the value that was chosen. */
function changeTo(what: string, value: string) {
  switch (what) {
    case "group":
      return { travelBatchId: value };
    case "call":
      return { callingStatus: CALL_CHOICES.find((choice) => choice.value === value)?.value };
    case "food":
      return { foodPreference: FOOD_CHOICES.find((one) => one === value) };
    case "guest":
      return { guestType: GUEST_CHOICES.find((one) => one === value) };
    case "pay":
      return { paymentType: PAY_CHOICES.find((one) => one === value) };
    case "room":
      return { roomType: ROOM_TYPES.find((one) => one === value) };
    default:
      return { travelHub: value };
  }
}

/** The groups that all of these people could be in: those of their trip, when they have one trip. */
function useGroupsOf(people: readonly PersonLine[]) {
  const jobs = new Set(people.map(({ trip }) => String(trip.jobCardId)));
  const groups = useTripGroups(jobs.size === 1 ? [...jobs].join("") : "") ?? [];
  return groups.flatMap((group) =>
    group.travelBatchId
      ? [
          {
            label: `${groupName(group)}, ${dayRange(group.startDate, group.endDate)}`,
            value: String(group.travelBatchId),
          },
        ]
      : []
  );
}

/** Everybody as they were when they came in this panel, whoever changed them since. */
function useSeenPeople(people: readonly PersonLine[]) {
  const [seen, setSeen] = useState<ReadonlyMap<string, PersonLine["person"]>>(new Map());
  const isNew = people.filter(({ person }) => !seen.has(person.id));
  if (isNew.length > 0) {
    setSeen(new Map([...seen, ...isNew.map(({ person }) => [person.id, person] as const)]));
  }
  return seen;
}

/** One change for everybody who is ticked. */
export function SeveralPanel({ id }: { id: string }) {
  const { finish, isLeft } = useOperations();
  const { chosen } = usePeopleView(id);
  const people = useTableLines(id).lines.filter(({ person }) => chosen.has(person.id));
  const seen = useSeenPeople(people);
  /** What the server said somebody has by now, so that the next press may change that. */
  const toldRef = useRef<Readonly<Record<string, string>>>({});
  const updateMany = useMutation(api.crm.travellers.updateMany);
  const setVisas = useSetVisas();
  const save = useSave(plural(people.length, "person", "people"));
  const ask = useAskMany();
  const groups = useGroupsOf(people);
  const staffId = useStaffId();
  const [what, setWhat] = useState("visa");
  const [value, setValue] = useState("");
  useReportUnsavedChanges(value !== "" && people.length > 0);
  if (people.length === 0) {
    return <PanelMessage>Tick the people in the table first.</PanelMessage>;
  }
  const words = plural(people.length, "person", "people");
  const choices = what === GROUP.value ? groups : lookUp(CHOICES, what);
  const send = async () => {
    // As it is saved: "Delhi " is no other place than "Delhi".
    const wanted = value.trim();
    const visa = asVisaStatus(wanted);
    const field = lookUp(FIELDS, what) ?? "travelHub";
    // Whoever has it already is not changed, and not counted.
    const turned = people
      .map(({ person }) => person)
      .filter((person) => !hasValue(person, field, wanted));
    if (turned.length === 0) {
      changePeopleView(id, { chosen: new Set() });
      finish({ message: `${words} had that already. Nothing changed.` });
      return;
    }
    const some = plural(turned.length, "person", "people");
    const ids = turned.map((person) => person.id);
    const shown = (choices ?? []).find((one) => one.value === wanted)?.label ?? wanted;
    const name = CHANGES.find((one) => one.value === what)?.label ?? GROUP.label;
    const agreed = await ask(turned.length, {
      confirmLabel: `Change ${some}`,
      message: `${name} becomes "${shown}" for all of them.${
        what === GROUP.value ? " Whoever moves to another group gives up their room." : ""
      } You can take it back above the table of people.`,
      title: `Change ${some}?`,
    });
    if (!agreed) {
      return;
    }
    let reached = 0;
    const left: { now: string; personId: string }[] = [];
    const seenPeople = turned.map((person) => seen.get(person.id) ?? person);
    const isSaved = await save.run(async (onStep) => {
      reached = await noteManyChange(
        {
          by: staffId,
          field,
          label: `${name}: ${shown}`,
          people: ids,
          value: wanted,
        },
        async (press, onReached) => {
          if (what === "visa" && visa) {
            const kept = await setVisas(ids, visa, {
              onReached,
              onStep,
              press,
              seen: new Map([...visasSeen(seenPeople), ...Object.entries(toldRef.current)]),
            });
            left.push(...kept.map((one) => ({ now: one.status, personId: one.travellerId })));
            return;
          }
          await partsInTurn(
            ids,
            PEOPLE_AT_ONCE,
            async (travellerIds) => {
              const answer = await updateMany({
                ...changeTo(what, wanted),
                press,
                seenValues: { ...valuesSeen(seenPeople, field, travellerIds), ...toldRef.current },
                travellerIds,
              });
              onReached(answer.changedIds);
              // A server from before this page left nobody out.
              left.push(
                ...(answer.left ?? []).map((one) => ({ now: one.value, personId: one.travellerId }))
              );
            },
            onStep
          );
        }
      );
      if (left.length > 0) {
        const nameOf = new Map(
          turned.map((person) => [String(person.id), personName(person.fullName)])
        );
        const kept = left.slice(0, NAMED).map(({ now, personId }) => {
          const inWords = (choices ?? []).find((one) => one.value === now)?.label ?? now;
          return `${nameOf.get(personId)}${inWords ? ` (${inWords})` : ""}`;
        });
        const more = left.length > NAMED ? ` and ${left.length - NAMED} more` : "";
        toldRef.current = Object.fromEntries(left.map(({ now, personId }) => [personId, now]));
        if (!isLeft()) {
          changePeopleView(id, { chosen: new Set(left.map(({ personId }) => personId)) });
        }
        throw new Error(
          `Someone else changed ${plural(left.length, "person", "people")} meanwhile, so nothing changed for them: ${kept.join(", ")}${more}. Check it, then press again to change them too.`
        );
      }
    });
    if (isSaved) {
      // The same panel, opened again meanwhile, still needs the people it is about.
      if (!isLeft()) {
        changePeopleView(id, { chosen: new Set() });
      }
      const hadIt = people.length - reached;
      const changed = plural(reached, "person", "people");
      finish({ message: `${changed} changed.${hadIt > 0 ? ` ${hadIt} had that already.` : ""}` });
    }
  };
  const names = people.slice(0, NAMED).map(({ person }) => personName(person.fullName));
  return (
    <PanelForm
      label={`Change ${words}`}
      onSave={send}
      problems={() => ({ value: value.trim() ? "" : "Choose what to change it to." })}
      save={save}
    >
      <div className="grid gap-4">
        <Select
          fieldKey="what"
          label="What to change"
          onChange={(next: string) => {
            setWhat(next);
            toldRef.current = {};
            setValue("");
          }}
          options={groups.length > 0 ? [...CHANGES, GROUP] : CHANGES}
          value={what}
        />
        {choices ? (
          <Select
            fieldKey="value"
            label="Change it to"
            onChange={setValue}
            options={[{ label: "Choose", value: "" }, ...choices]}
            required
            value={value}
          />
        ) : (
          <Input fieldKey="value" label="Change it to" onChange={setValue} required value={value} />
        )}
      </div>
      <p className="ops-why">
        {names.join(", ")}
        {people.length > NAMED ? ` and ${people.length - NAMED} more` : ""}
      </p>
      <Progress save={save} />
    </PanelForm>
  );
}
