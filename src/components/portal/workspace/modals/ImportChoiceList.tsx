"use client";

import { FormNote, Select } from "@/components/portal/PortalModalForm";
import { Checkbox } from "@/components/ui/application-checkbox";
import { formatCount } from "@/lib/countMessage";
import type { ImportPicks } from "./spreadsheetModalRuntime";

/** One guest of the sheet that the person uploading can decide about. */
export interface ImportChoiceRow {
  id: string;
  lines: string[];
  name: string;
  /** Where the row stands in the file. */
  place: string;
}

const VISIBLE_CHOICES = 8;
const LEAVE = "leave";
const PICK = "pick";

export const NO_PICKS: ImportPicks = { all: false, except: [] };
export const isPicked = ({ all, except }: ImportPicks, id: string) => all !== except.includes(id);

function flipped({ all, except }: ImportPicks, id: string): ImportPicks {
  return {
    all,
    except: except.includes(id) ? except.filter((other) => other !== id) : [...except, id],
  };
}

function ChoiceRows({
  onChange,
  pickLabel,
  picks,
  rows,
}: {
  onChange: (picks: ImportPicks) => void;
  pickLabel: string;
  picks: ImportPicks;
  rows: ImportChoiceRow[];
}) {
  return (
    <ul className="mt-1 text-brand-dark text-sm">
      {rows.map(({ id, lines, name, place }) => (
        <li
          className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1 border-brand-border border-t py-2 first:border-t-0"
          key={id}
        >
          <div className="min-w-0">
            <div className="font-medium">
              {name} <span className="font-normal text-brand-muted">{place}</span>
            </div>
            {lines.map((line) => (
              <div className="break-words" key={line}>
                {line}
              </div>
            ))}
          </div>
          <Checkbox
            aria-label={`${pickLabel}: ${name}`}
            checked={isPicked(picks, id)}
            className="min-h-9 pointer-coarse:min-h-11 gap-2 text-sm"
            onCheckedChange={() => onChange(flipped(picks, id))}
          >
            {pickLabel}
          </Checkbox>
        </li>
      ))}
    </ul>
  );
}

/** Guests that stay as they are unless the person uploading says otherwise, for all or for one. */
export function ImportChoiceList({
  labels,
  note,
  onChange,
  picks,
  rows,
  title,
}: {
  labels: { all: string; leave: string; pick: string; pickOne: string };
  note: string;
  onChange: (picks: ImportPicks) => void;
  picks: ImportPicks;
  rows: ImportChoiceRow[];
  title: string;
}) {
  if (rows.length === 0) {
    return null;
  }
  const list = { onChange, pickLabel: labels.pickOne, picks };
  const hidden = rows.slice(VISIBLE_CHOICES);
  return (
    <section className="col-span-full min-w-0 space-y-2">
      <h3 className="font-medium text-brand-dark text-sm">
        {title}{" "}
        <span className="font-normal text-brand-muted tabular-nums">
          {formatCount(rows.length, "guest")}
        </span>
      </h3>
      <FormNote>{note}</FormNote>
      <div className="max-w-sm">
        <Select
          label={labels.all}
          onChange={(value: string) => onChange({ all: value === PICK, except: [] })}
          options={[
            { label: labels.leave, value: LEAVE },
            { label: labels.pick, value: PICK },
          ]}
          value={picks.all ? PICK : LEAVE}
        />
      </div>
      <ChoiceRows {...list} rows={rows.slice(0, VISIBLE_CHOICES)} />
      {hidden.length > 0 ? (
        <details>
          <summary className="inline-flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center font-medium text-[length:var(--portal-meta-size)] text-citius-blue">
            Show {formatCount(hidden.length, "more guest", "more guests")}
          </summary>
          <ChoiceRows {...list} rows={hidden} />
        </details>
      ) : null}
    </section>
  );
}
