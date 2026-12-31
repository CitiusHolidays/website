"use client";

import { useRef, useState } from "react";
import { EntityModalFieldSection } from "@/components/portal/entityModal/EntityModalFieldSection";
import { Select } from "@/components/portal/PortalModalForm";
import { Button } from "@/components/ui/application-button";
import { inputVariants } from "@/components/ui/application-field-variants";
import { Select as StaffSelect } from "@/components/ui/application-select";
import { formatCount } from "@/lib/countMessage";
import type {
  SheetChoices,
  SheetColumn,
  SheetReading,
  SheetTab,
  SheetTabChoice,
} from "@/lib/portal/sheetReading";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";
const LETTERS = 26;

/** The letters Excel shows above a column. */
function columnLetters(index: number): string {
  const last = String.fromCharCode(65 + (index % LETTERS));
  return index < LETTERS ? last : `${columnLetters(Math.floor(index / LETTERS) - 1)}${last}`;
}
const columnName = ({ heading, index }: SheetColumn) => heading || `Column ${columnLetters(index)}`;

const SAMPLE_LENGTH = 24;
const shortText = (text: string) =>
  text.length > SAMPLE_LENGTH ? `${text.slice(0, SAMPLE_LENGTH)}…` : text;

interface MatchColumnsProps {
  fields: SheetReading["fields"];
  onChoose: (choice: SheetTabChoice) => void;
  onDone: () => void;
  tab: SheetTab;
}

/** The sheet's own headings with a few of its cells, each beside what it holds. */
function MatchColumns({ fields, onChoose, onDone, tab }: MatchColumnsProps) {
  const [columns, setColumns] = useState(
    () => new Map(tab.columns.map(({ field, index }) => [index, field] as const))
  );
  const options = [
    { label: "Leave out", value: "" },
    ...fields.map(({ id: value, label }) => ({ label, value })),
  ];
  const setField = (index: number, field: string) =>
    setColumns((current) => {
      const next = new Map(current);
      for (const [other, taken] of current) {
        // One column for each field: the one chosen last.
        if (field && taken === field) {
          next.set(other, "");
        }
      }
      return next.set(index, field);
    });
  const applyColumns = () => {
    onChoose({ columns, headingRow: tab.headingRow, read: true });
    onDone();
  };
  return (
    <div className="mt-3 rounded-lg border border-brand-border p-4">
      <h4 className="font-medium text-brand-dark text-sm">Say what each column holds</h4>
      <p className={`mt-0.5 ${META}`}>
        This counts for this upload only. Columns you leave out are not saved.
      </p>
      <div className="mt-3 max-w-xl">
        <Select
          label="Row with the headings"
          onChange={(value: string) => onChoose({ headingRow: Number(value), read: true })}
          options={tab.headingRowChoices.map(({ label, value }) => ({
            label,
            value: String(value),
          }))}
          value={String(tab.headingRow)}
        />
      </div>
      <ul className="mt-3 divide-y divide-brand-border">
        {tab.columns.map((column) => (
          <li
            className="grid items-center gap-x-6 gap-y-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]"
            key={column.index}
          >
            <div className="min-w-0">
              <p className="break-words font-medium text-brand-dark text-sm">
                {columnName(column)}
              </p>
              <p className={`break-words ${META}`}>
                {column.samples.length > 0 ? column.samples.join(" · ") : "No values"}
              </p>
            </div>
            <StaffSelect
              aria-label={columnName(column)}
              className={`${inputVariants({ surface: "staff" })} portal-field`}
              onValueChange={(value: string) => setField(column.index, value)}
              options={options}
              value={columns.get(column.index) ?? ""}
            />
          </li>
        ))}
      </ul>
      <Button className="portal-outline-btn mt-3" onClick={applyColumns} type="button">
        Use these columns
      </Button>
    </div>
  );
}

function usedColumns(tab: SheetTab, fields: SheetReading["fields"]) {
  const labels = new Map(fields.map(({ id, label }) => [id, label]));
  return tab.columns.flatMap((column) => {
    const label = labels.get(column.field);
    const heading = columnName(column);
    if (!label) {
      return [];
    }
    const [plainLabel = label] = label.split(" (");
    const isSame = plainLabel.toLowerCase() === heading.toLowerCase();
    return [isSame ? plainLabel : `${label} from “${heading}”`];
  });
}

/** A tab that is read: its columns, and the step to change them. */
function ReadTab({
  canLeaveOut,
  fields,
  onChoose,
  tab,
}: Omit<MatchColumnsProps, "onDone"> & { canLeaveOut: boolean }) {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<boolean | null>(null);
  const isAsked = tab.questions.length > 0;
  const isOpen = isAsked || (opened ?? tab.suggestsMatching);
  const used = usedColumns(tab, fields);
  const leftOut = tab.columns
    .filter(({ field }) => !field)
    .map((column) => {
      const [sample] = column.samples;
      return sample ? `${columnName(column)} (${shortText(sample)})` : columnName(column);
    });
  const close = () => {
    setOpened(false);
    // The step that had focus is gone, and the button works again only after this change is drawn.
    requestAnimationFrame(() => toggleRef.current?.focus());
  };
  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 className="break-words font-medium text-brand-dark text-sm">
          {tab.name}{" "}
          <span className="font-normal text-brand-muted tabular-nums">
            {formatCount(tab.rowCount, "row")}
            {tab.sourceHeadingRow > 0
              ? `, headings in row ${tab.sourceHeadingRow}`
              : ", no headings"}
          </span>
        </h3>
        <div className="flex flex-wrap gap-x-2 max-sm:-ml-[0.6rem]">
          {canLeaveOut ? (
            <Button
              className="portal-quiet-btn mr-0"
              onClick={() => onChoose({ read: false })}
              type="button"
            >
              Leave this tab out
            </Button>
          ) : null}
          <Button
            aria-expanded={isOpen}
            className="portal-quiet-btn mr-0"
            disabled={isAsked}
            onClick={() => setOpened(!isOpen)}
            ref={toggleRef}
            type="button"
          >
            {isOpen ? "Hide columns" : "Change columns"}
          </Button>
        </div>
      </div>
      {tab.questions.map((question) => (
        <p className="mt-1 text-portal-attention text-sm" key={question}>
          {question}
        </p>
      ))}
      <p className="mt-1 break-words text-brand-dark text-sm">
        <span className="text-brand-muted">Used:</span> {used.join(", ") || "none yet"}
      </p>
      {leftOut.length > 0 ? (
        <p className="mt-1 break-words text-brand-dark text-sm">
          <span className="text-brand-muted">Left out:</span> {leftOut.join(", ")}
        </p>
      ) : null}
      {isOpen ? (
        <MatchColumns
          fields={fields}
          key={tab.headingRow}
          onChoose={onChoose}
          onDone={close}
          tab={tab}
        />
      ) : null}
    </section>
  );
}

function OtherTabs({
  isAnyRead,
  onRead,
  tabs,
}: {
  isAnyRead: boolean;
  onRead: (name: string) => void;
  tabs: SheetTab[];
}) {
  if (tabs.length === 0) {
    return null;
  }
  return (
    <section className="min-w-0">
      <h3 className="font-medium text-brand-dark text-sm">
        {isAnyRead ? "Other tabs, not read" : "Tabs, not read"}
      </h3>
      <ul className="mt-1 divide-y divide-brand-border text-sm">
        {tabs.map(({ name, rowCount, why }) => (
          <li className="flex flex-wrap items-center justify-between gap-x-4 py-1" key={name}>
            <p className="min-w-0 break-words text-brand-dark">
              {name}{" "}
              <span className="text-brand-muted tabular-nums">
                {formatCount(rowCount, "row")}. {why}
              </span>
            </p>
            {rowCount > 0 ? (
              <Button
                aria-label={`Read ${name} too`}
                className="portal-quiet-btn mr-0"
                onClick={() => onRead(name)}
                type="button"
              >
                Read it too
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

const DAY_ORDERS = [
  { label: "Choose…", value: "" },
  { label: "The day (31/12)", value: "day" },
  { label: "The month (12/31)", value: "month" },
];

/** What an import found in the file, and where staff say what it could not tell. */
export function SheetReadingPanel({
  choices,
  onChoose,
  reading,
}: {
  choices: SheetChoices;
  onChoose: (choices: SheetChoices) => void;
  reading: SheetReading;
}) {
  const { dayOrderExample, fields, notes, problem, tabs } = reading;
  const read = tabs.filter(({ isRead }) => isRead);
  const chooseTab = (name: string, choice: SheetTabChoice) =>
    onChoose({
      ...choices,
      tabs: new Map(choices.tabs).set(name, choice),
    });
  const isAsked = read.some(({ questions }) => questions.length > 0);
  return (
    <EntityModalFieldSection
      columns={1}
      description="Which tab and which columns of the file are used."
      title="What was found in the file"
    >
      {problem && !isAsked ? <p className="text-portal-attention text-sm">{problem}</p> : null}
      {read.map((tab) => (
        <ReadTab
          canLeaveOut={tabs.length > 1}
          fields={fields}
          key={tab.name}
          onChoose={(choice) => chooseTab(tab.name, choice)}
          tab={tab}
        />
      ))}
      {dayOrderExample ? (
        <div className="max-w-xl">
          <Select
            help="Some dates in this file only make sense with the month first."
            label={`Dates such as ${dayOrderExample} start with`}
            onChange={(value: string) =>
              onChoose({
                ...choices,
                dayOrder: value === "day" || value === "month" ? value : undefined,
              })
            }
            options={DAY_ORDERS}
            required
            value={choices.dayOrder ?? ""}
          />
        </div>
      ) : null}
      {notes.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-brand-dark text-sm">
          {notes.map((note) => (
            <li className="break-words" key={note}>
              {note}
            </li>
          ))}
        </ul>
      ) : null}
      <OtherTabs
        isAnyRead={read.length > 0}
        onRead={(name) => chooseTab(name, { ...choices.tabs?.get(name), read: true })}
        tabs={tabs.filter(({ isRead }) => !isRead)}
      />
    </EntityModalFieldSection>
  );
}
