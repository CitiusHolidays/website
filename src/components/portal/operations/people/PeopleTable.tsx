"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { ArrowDown, ArrowUp, Columns3, FileSpreadsheet, ListFilter, Plus } from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import {
  countWords,
  type Departure,
  groupName,
  personName,
  plural,
  tripThing,
  waitingPassportsStay,
} from "@/lib/portal/tripNeeds";
import { GhostRows } from "../GhostRows";
import { inTurn, partsInTurn } from "../inTurn";
import { ManyNotice } from "../ManyNotice";
import { noteManyChange } from "../manyChange";
import { useOperations } from "../operationsContext";
import { Problem, Progress, useSave, useShownPart } from "../panels/panelParts";
import { useAskMany } from "../useAskMany";
import { useStaffId } from "../useStaffId";
import { isGoing } from "../useTrip";
import {
  changePeopleView,
  isNarrowed,
  linesOnShow,
  noteTableLines,
  type PeopleColumn,
  type PeopleView,
  type PersonLine,
  shownColumns,
  usePeopleView,
  useSavedColumns,
} from "./peopleState";

const ROWS = 50;
const DELETE_AT_ONCE = 32;
const NAMED = 5;

/**
 * What each person was like when they were ticked, since a live table changes under the ticks. After a
 * refused delete `lookAgain` takes them as they are now, and the next change that arrives.
 */
function useSeenSinceChosen(chosen: readonly PersonLine[]) {
  const live = new Map(chosen.map(({ person }) => [String(person.id), person.version ?? ""]));
  const [seen, setSeen] = useState<ReadonlyMap<string, string>>(live);
  const [isLooking, setIsLooking] = useState(false);
  const isChanged = (id: string) => seen.has(id) && seen.get(id) !== live.get(id);
  if (isLooking && [...live.keys()].some(isChanged)) {
    setSeen(live);
    setIsLooking(false);
  } else if (seen.size !== live.size || [...live.keys()].some((id) => !seen.has(id))) {
    setSeen(new Map([...live].map(([id, version]) => [id, seen.get(id) ?? version])));
  }
  return {
    changed: chosen.filter(({ person }) => isChanged(person.id)),
    lookAgain: () => setIsLooking(true),
    /** What a delete sends of it. An older server has no versions, and gets none. */
    sent: (ids: readonly string[]) => {
      const versions = ids.flatMap((id) => {
        const version = seen.get(id);
        return version ? [[id, version]] : [];
      });
      return versions.length > 0 ? { seenVersions: Object.fromEntries(versions) } : {};
    },
  };
}

function ChosenTools({
  chosen,
  hidden,
  tableKey,
}: {
  chosen: readonly PersonLine[];
  /** Those of them the search or the filter leaves out now. */
  hidden: readonly PersonLine[];
  tableKey: string;
}) {
  const { open } = useOperations();
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const setTravelling = useMutation(api.crm.rooms.setTravelling);
  const removeMany = useMutation(api.crm.travellers.removeMany);
  const save = useSave(plural(chosen.length, "person", "people"));
  const ask = useAskMany();
  const staffId = useStaffId();
  const clear = () => changePeopleView(tableKey, { chosen: new Set() });
  const people = plural(chosen.length, "person", "people");
  const everybodyIsOut = chosen.every(({ person }) => !isGoing(person));
  const askTravelling = async () => {
    const travelling = everybodyIsOut;
    const turned = chosen
      .map(({ person }) => person)
      .filter((person) => isGoing(person) !== travelling);
    const some = plural(turned.length, "person", "people");
    const agreed = await ask(turned.length, {
      confirmLabel: travelling ? "Travelling again" : "Not travelling",
      message: travelling
        ? `${some} count again in every sheet, count and room. Who had a room may get another one.`
        : `${some} leave every sheet, count and room. Their details stay, and you can take it back on this page.`,
      title: travelling ? `${some} travelling again?` : `${some} not travelling?`,
    });
    if (!agreed) {
      return;
    }
    const isSaved = await save.run((onStep) =>
      noteManyChange(
        {
          by: staffId,
          field: "going",
          label: travelling ? "Travelling again" : "Not travelling",
          people: turned.map(({ id }) => id),
          value: String(travelling),
        },
        (press, onReached) =>
          inTurn(
            turned,
            async ({ id }) => {
              const { changed } = await setTravelling({
                press,
                travellerId: id,
                travelling,
              });
              onReached(changed ? [id] : []);
            },
            onStep
          )
      )
    );
    if (isSaved) {
      clear();
      toast.success(`${travelling ? "Travelling again" : "Not travelling"}: ${some}.`);
    }
  };
  const seen = useSeenSinceChosen(chosen);
  const askDelete = async () => {
    const { changed } = seen;
    if (changed.length > 0) {
      const names = changed.slice(0, NAMED).map(({ person }) => personName(person.fullName));
      const more = changed.length > NAMED ? ` and ${changed.length - NAMED} more` : "";
      await save.run(() =>
        Promise.reject(
          new Error(
            `${names.join(", ")}${more} ${changed.length === 1 ? "was" : "were"} changed since you chose them, so nobody was deleted. Look again, then delete them if they should still go.`
          )
        )
      );
      seen.lookAgain();
      return;
    }
    const agreed = await confirm({
      confirmLabel: "Delete",
      danger: true,
      message: `${people} and their passports leave for good.${
        hidden.length > 0
          ? ` Not in the list you see now: ${hidden.map(({ person }) => personName(person.fullName)).join(", ")}.`
          : ""
      }${waitingPassportsStay(chosen.map(({ trip }) => trip))}`,
      title: `Delete ${people}?`,
    });
    if (!agreed) {
      return;
    }
    // Children first: a guardian who goes is taken off their children, which changes those.
    const hasGuardian = ({ person }: PersonLine) =>
      Number(person.isMinor === true || person.guardians.length > 0);
    const ids = [...chosen]
      .sort((one, other) => hasGuardian(other) - hasGuardian(one))
      .map(({ person }) => person.id);
    const isSaved = await save.run((onStep) =>
      noteManyChange(
        {
          by: staffId,
          field: "deleted",
          label: "Deleted",
          people: ids,
          value: null,
        },
        (_press, onReached) =>
          partsInTurn(
            ids,
            DELETE_AT_ONCE,
            async (travellerIds) => {
              await removeMany({ ...seen.sent(travellerIds), travellerIds });
              onReached(travellerIds);
            },
            onStep
          )
      )
    );
    if (isSaved) {
      clear();
      toast.success(`${people} deleted.`);
    } else {
      seen.lookAgain();
    }
  };
  const trips = new Set(chosen.map(({ trip }) => trip.jobCardId));
  const [first] = chosen;
  return (
    <fieldset aria-label="The people you chose" className="ops-tools ops-tools-stay">
      <b>
        {countWords(chosen.length)} chosen
        {hidden.length > 0 ? `, ${hidden.length} of them not in this list` : ""}
      </b>
      <Button onClick={() => open(`several.${tableKey}`)} type="button" variant="primary">
        Change
      </Button>
      <Button disabled={save.busy} onClick={askTravelling} type="button" variant="outline">
        {everybodyIsOut ? "Travelling again" : "Not travelling"}
      </Button>
      {trips.size === 1 && first ? (
        <Button
          onClick={() => open(tripThing("sheets", first.trip))}
          type="button"
          variant="outline"
        >
          Download
        </Button>
      ) : null}
      <Button disabled={save.busy} onClick={askDelete} type="button" variant="danger">
        Delete
      </Button>
      <Button onClick={clear} type="button" variant="outline">
        Clear
      </Button>
      <Progress save={save} />
      <Problem>{save.problem}</Problem>
    </fieldset>
  );
}

function TableTools({
  tableKey,
  trip,
  view,
}: {
  tableKey: string;
  trip?: Departure;
  view: PeopleView;
}) {
  const { open, reader } = useOperations();
  const filtersOn = Object.values(view.filters).filter(Boolean).length;
  const search = (event: ChangeEvent<HTMLInputElement>) =>
    changePeopleView(tableKey, { search: event.target.value });
  return (
    <div className="ops-tools">
      <PortalSearchField
        label="Find a person"
        onChange={search}
        placeholder={trip ? "Find a person" : "A name, client or job card"}
        value={view.search}
        wrapperClassName="w-full sm:w-60"
      />
      <Button onClick={() => open(`filters.${tableKey}`)} type="button" variant="outline">
        <ListFilter aria-hidden="true" size={16} />
        {filtersOn > 0 ? `Filter, ${filtersOn} on` : "Filter"}
      </Button>
      <Button onClick={() => open(`columns.${tableKey}`)} type="button" variant="outline">
        <Columns3 aria-hidden="true" size={16} /> Columns
      </Button>
      {!trip && reader.canEdit ? (
        <Button
          className="sm:ml-auto"
          onClick={() => open("bringIn.people")}
          type="button"
          variant="outline"
        >
          <FileSpreadsheet aria-hidden="true" size={16} /> Bring in a sheet
        </Button>
      ) : null}
      {trip && reader.canEdit ? (
        <Button
          className="sm:ml-auto"
          onClick={() => open(tripThing("add", trip))}
          type="button"
          variant="outline"
        >
          <Plus aria-hidden="true" size={16} /> Add a person
        </Button>
      ) : null}
    </div>
  );
}

function Heading({
  id,
  label,
  tableKey,
  view,
}: {
  id: string;
  label: string;
  tableKey: string;
  view: PeopleView;
}) {
  const isSorted = view.sort === id;
  const Arrow = view.sortsDown ? ArrowDown : ArrowUp;
  let order: "ascending" | "descending" | undefined;
  if (isSorted) {
    order = view.sortsDown ? "descending" : "ascending";
  }
  const sort = () =>
    changePeopleView(tableKey, { sort: id, sortsDown: isSorted ? !view.sortsDown : false });
  return (
    <th aria-sort={order} scope="col">
      <button onClick={sort} type="button">
        {label}
        {isSorted ? <Arrow aria-hidden="true" size={14} /> : null}
      </button>
    </th>
  );
}

function PersonRow({
  canChoose,
  columns,
  isChosen,
  line,
  onChoose,
}: {
  canChoose: boolean;
  columns: readonly PeopleColumn[];
  isChosen: boolean;
  line: PersonLine;
  onChoose: (isChosen: boolean, toHere: boolean) => void;
}) {
  const { open } = useOperations();
  const { person, trip } = line;
  const going = isGoing(person);
  let note = "";
  if (!going) {
    note = "Not travelling";
  } else if (person.isMinor) {
    note = "Child";
  }
  return (
    <tr data-off={!going || undefined}>
      {canChoose ? (
        <td className="ops-check">
          <Checkbox
            aria-label={`Choose ${personName(person.fullName)}`}
            checked={isChosen}
            onCheckedChange={(checked, { event }) =>
              onChoose(checked === true, event instanceof MouseEvent && event.shiftKey)
            }
          />
        </td>
      ) : null}
      <th scope="row">
        <button
          className="ops-name"
          onClick={() => open(tripThing("person", trip, person.id))}
          type="button"
        >
          {personName(person.fullName)}
        </button>
        {note ? <span className="ops-small"> {note}</span> : null}
      </th>
      {columns.map(({ id, label, text, tone }) => {
        const words = going || id === "trip" || id === "group" ? text(line) : "";
        return (
          <td data-label={label} data-tone={tone?.(words) || undefined} key={id}>
            {words}
          </td>
        );
      })}
    </tr>
  );
}

/** How many people a search or a filter leaves, and one press for all of them. */
function CountLine({
  canChoose,
  isWhole,
  onChooseAll,
  shown,
  view,
}: {
  canChoose: boolean;
  isWhole: boolean;
  onChooseAll: () => void;
  shown: readonly PersonLine[];
  view: PeopleView;
}) {
  const off = shown.filter(({ person }) => !isGoing(person)).length;
  const isAllChosen = shown.every(({ person }) => view.chosen.has(person.id));
  const matches = isWhole
    ? plural(shown.length, "person matches", "people match")
    : "Looking through everybody";
  return (
    <div className="ops-count">
      <span role="status">{isNarrowed(view) ? `${matches}.` : ""}</span>
      {canChoose && isWhole && shown.length > 1 && !isAllChosen ? (
        <Button className="ops-link" onClick={onChooseAll} type="button">
          Choose all {countWords(shown.length)}
          {off > 0 ? `, with ${off} not travelling` : ""}
        </Button>
      ) : null}
    </div>
  );
}

/** One table of people: on a trip, and over all trips. */
export function PeopleTable({
  isWhole,
  lines,
  showsParts = false,
  tableKey,
  trip,
}: {
  /** Everybody is here. Until then no number of matches is said and nobody can choose all. */
  isWhole: boolean;
  lines: readonly PersonLine[];
  /** The lines come in an order that later ones only add to, so they show before all are here. */
  showsParts?: boolean;
  tableKey: string;
  trip?: Departure;
}) {
  const { reader } = useOperations();
  const view = usePeopleView(tableKey);
  const lastIdRef = useRef("");
  const saved = useSavedColumns();
  const hasGroups = lines.some(({ person }) => person.travelBatchId !== "");
  const columns = shownColumns(reader, trip !== undefined, saved, hasGroups);
  // Half a sorted list would jump with every part that comes in, so it shows once it is whole.
  const isLoading = !isWhole;
  const shown = isWhole || (showsParts && !view.sort) ? linesOnShow(lines, view, showsParts) : [];
  const { more, part } = useShownPart(shown, ROWS);
  const chosen = lines.filter(({ person }) => view.chosen.has(person.id));
  const onShow = new Set(shown.map(({ person }) => person.id));
  const isAllChosen = shown.length > 0 && shown.every(({ person }) => view.chosen.has(person.id));
  useEffect(() => noteTableLines(tableKey, { isWhole, lines }), [isWhole, lines, tableKey]);
  const chooseAll = (checked: boolean) =>
    changePeopleView(tableKey, {
      chosen: new Set(checked ? shown.map(({ person }) => person.id) : []),
    });
  /** With Shift, everybody from the row pressed before to this one. */
  const choose = (id: string, checked: boolean, toHere: boolean) => {
    const ids: string[] = shown.map(({ person }) => person.id);
    const [from, to] = [ids.indexOf(lastIdRef.current), ids.indexOf(id)];
    const isRange = toHere && from >= 0 && to >= 0;
    const next = new Set(view.chosen);
    for (const one of isRange ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [id]) {
      if (checked) {
        next.add(one);
      } else {
        next.delete(one);
      }
    }
    lastIdRef.current = id;
    changePeopleView(tableKey, { chosen: next });
  };
  const showEverybody = () => changePeopleView(tableKey, { filters: {}, search: "" });
  return (
    <>
      <ManyNotice isWhole={isWhole} people={lines.map(({ person }) => person)} />
      {chosen.length > 0 ? (
        <ChosenTools
          chosen={chosen}
          hidden={chosen.filter(({ person }) => !onShow.has(person.id))}
          tableKey={tableKey}
        />
      ) : (
        <TableTools tableKey={tableKey} trip={trip} view={view} />
      )}
      <CountLine
        canChoose={reader.canEdit}
        isWhole={isWhole}
        onChooseAll={() => chooseAll(true)}
        shown={shown}
        view={view}
      />
      {shown.length > 0 ? (
        <table className="ops-people">
          <thead>
            <tr>
              {reader.canEdit ? (
                <th className="ops-check" scope="col">
                  <Checkbox
                    aria-label={
                      isWhole ? `Choose all ${shown.length}` : "Everybody is not here yet"
                    }
                    checked={isAllChosen}
                    disabled={!isWhole}
                    onCheckedChange={(checked) => chooseAll(checked === true)}
                  />
                </th>
              ) : null}
              <Heading id="name" label="Name" tableKey={tableKey} view={view} />
              {columns.map(({ id, label }) => (
                <Heading id={id} key={id} label={label} tableKey={tableKey} view={view} />
              ))}
            </tr>
          </thead>
          <tbody>
            {part.map((line) => (
              <PersonRow
                canChoose={reader.canEdit}
                columns={columns}
                isChosen={view.chosen.has(line.person.id)}
                key={line.person.id}
                line={line}
                onChoose={(checked, toHere) => choose(line.person.id, checked, toHere)}
              />
            ))}
          </tbody>
        </table>
      ) : null}
      {more}
      {isLoading ? (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Loading the people…
          </p>
          <GhostRows />
        </div>
      ) : null}
      {shown.length === 0 && !isLoading ? (
        <div className="ops-more">
          <p>Nobody matches.</p>
          <Button className="ops-link" onClick={showEverybody} type="button">
            Show everybody
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** "Everybody, 300", "Group 1, 100": one press narrows the table to a group. */
export function GroupChips({
  groups,
  tableKey,
  total,
}: {
  groups: readonly Departure[];
  tableKey: string;
  total: number;
}) {
  const { filters } = usePeopleView(tableKey);
  const choose = (group: string) => changePeopleView(tableKey, { filters: { ...filters, group } });
  const chips = [
    { id: "", label: `Everybody, ${total}` },
    ...groups.flatMap((group) =>
      group.travelBatchId
        ? [{ id: String(group.travelBatchId), label: `${groupName(group)}, ${group.travellers}` }]
        : []
    ),
  ];
  return (
    <fieldset aria-label="Groups" className="ops-chips">
      {chips.map(({ id, label }) => (
        <button
          aria-pressed={(filters.group ?? "") === id}
          key={id}
          onClick={() => choose(id)}
          type="button"
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}
