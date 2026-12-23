// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Plus, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Input } from "@/components/portal/PortalModalForm";
import type { GuideEditor } from "./guideEditor";
import {
  type GuideText,
  LIMITS,
  type Line,
  type LinesKind,
  lineField,
  newLineKey,
  type SectionKind,
  type SectionText,
} from "./guideText";

const WORDS = {
  emergencyNumbers: {
    add: "Add a number",
    first: "Service",
    firstHint: "Police",
    line: "number",
    second: "Number",
    secondHint: "112",
  },
  places: {
    add: "Add a place",
    first: "Place",
    firstHint: "Shankaracharya Temple",
    line: "place",
    second: "What to look for on the map",
    secondHint: "Its name, unless you write more",
  },
  usefulWords: {
    add: "Add a word",
    first: "What to say",
    firstHint: "Thank you",
    line: "word",
    second: "The local word",
    secondHint: "Arigato",
  },
} as const satisfies Record<LinesKind, Record<string, string>>;

const changeLines = (text: GuideText, kind: SectionKind, edit: (lines: Line[]) => Line[]) => ({
  ...text,
  sections: text.sections.map((section) =>
    section.kind === kind ? { ...section, lines: edit(section.lines) } : section
  ),
});

function LineFields({
  first,
  kind,
  line,
  messageOf,
  onChange,
  onEnter,
  onInside,
  onRemove,
}: {
  /** The column names show above the first line only. Screen readers hear them on each. */
  first: boolean;
  kind: LinesKind;
  line: Line;
  messageOf: (field: string) => string;
  onChange: (patch: Partial<Line>) => void;
  onEnter: () => void;
  onInside: (field: string | null) => void;
  onRemove: () => void;
}) {
  const words = WORDS[kind];
  const enter = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onEnter();
    }
  };
  const enterLine = () => onInside(line.key);
  const leave = () => onInside(null);
  const name = line.first.trim() || line.second.trim() || `this ${words.line}`;
  return (
    <li
      className={`flex items-start gap-2 ${first ? "" : "[&_label>span:first-child]:sr-only"}`}
      data-line={line.key}
    >
      <div className="grid min-w-0 flex-1 grid-cols-2 items-start gap-2">
        <Input
          autoComplete="off"
          error={messageOf(lineField(line.key, "first"))}
          fieldKey={lineField(line.key, "first")}
          label={words.first}
          onBlur={leave}
          onChange={(value: string) => onChange({ first: value })}
          onFocus={enterLine}
          onKeyDown={enter}
          placeholder={first ? words.firstHint : ""}
          value={line.first}
        />
        <Input
          autoComplete="off"
          error={messageOf(lineField(line.key, "second"))}
          fieldKey={lineField(line.key, "second")}
          inputMode={kind === "emergencyNumbers" ? "tel" : undefined}
          label={words.second}
          onBlur={leave}
          onChange={(value: string) => onChange({ second: value })}
          onFocus={enterLine}
          onKeyDown={enter}
          placeholder={first ? words.secondHint : ""}
          value={line.second}
        />
      </div>
      <button
        aria-label={`Remove ${name}`}
        className={`portal-record-icon-btn pointer-coarse:size-11! ${first ? "mt-7.5 pointer-coarse:mt-6.5" : "mt-1 pointer-coarse:mt-0"}`}
        onClick={onRemove}
        title="Remove"
        type="button"
      >
        <X aria-hidden size={16} />
      </button>
    </li>
  );
}

/** The pairs of useful words and emergency numbers, or the places: a line each, added and removed. */
export function SectionLines({
  editor,
  messageOf,
  onInside,
  section,
}: {
  editor: GuideEditor;
  messageOf: (field: string) => string;
  onInside: (field: string | null) => void;
  section: SectionText & { kind: LinesKind };
}) {
  const { kind, lines } = section;
  const words = WORDS[kind];
  const most = kind === "places" ? LIMITS.places : LIMITS.rows;
  const boxRef = useRef<HTMLDivElement>(null);
  /** The line that takes the focus once it is there. */
  const [landing, setLanding] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ index: number; line: Line } | null>(null);
  useEffect(() => {
    if (landing) {
      boxRef.current
        ?.querySelector<HTMLElement>(`[data-line="${CSS.escape(landing)}"] input`)
        ?.focus();
    }
  }, [landing]);

  const edit = (change: (lines: Line[]) => Line[]) =>
    editor.change((now) => changeLines(now, kind, change));
  const add = () => {
    if (lines.length < most) {
      const key = newLineKey(section);
      edit((now) => [...now, { first: "", key, second: "" }]);
      setLanding(key);
    }
  };
  const goOn = (index: number) => {
    const next = lines[index + 1];
    if (next) {
      boxRef.current
        ?.querySelector<HTMLElement>(`[data-line="${CSS.escape(next.key)}"] input`)
        ?.focus();
    } else {
      add();
    }
  };
  const remove = (line: Line, index: number) => {
    const next = lines[index + 1] ?? lines[index - 1];
    const target = next ? `[data-line="${CSS.escape(next.key)}"] button` : "button[data-add]";
    boxRef.current?.querySelector<HTMLElement>(target)?.focus();
    edit((now) => now.filter(({ key }) => key !== line.key));
    setRemoved(line.first.trim() || line.second.trim() ? { index, line } : null);
    setLanding(null);
  };
  const putBack = () => {
    if (removed) {
      const key = newLineKey(section);
      edit((now) => [
        ...now.slice(0, removed.index),
        { ...removed.line, key },
        ...now.slice(removed.index),
      ]);
      setLanding(key);
      setRemoved(null);
    }
  };
  return (
    <div className="mt-4" ref={boxRef}>
      {lines.length > 0 ? (
        <ul className="grid gap-2">
          {lines.map((line, index) => (
            <LineFields
              first={index === 0}
              key={line.key}
              kind={kind}
              line={line}
              messageOf={messageOf}
              onChange={(patch) =>
                edit((now) => now.map((one) => (one.key === line.key ? { ...one, ...patch } : one)))
              }
              onEnter={() => goOn(index)}
              onInside={onInside}
              onRemove={() => remove(line, index)}
            />
          ))}
        </ul>
      ) : null}
      {removed ? (
        <p
          className="mt-2 flex flex-wrap items-center gap-x-2 text-brand-muted text-sm"
          role="status"
        >
          <span className="wrap-anywhere">
            {removed.line.first.trim() || removed.line.second.trim()} is removed.
          </span>
          <button className="portal-quiet-btn text-sm!" onClick={putBack} type="button">
            Put it back
          </button>
        </p>
      ) : null}
      {lines.length < most ? (
        <button
          className="portal-quiet-btn mt-1.5 -ml-2.5 gap-1.5 text-sm!"
          data-add=""
          onClick={add}
          type="button"
        >
          <Plus aria-hidden size={16} />
          {words.add}
        </button>
      ) : (
        <p className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          This section holds up to {most}.
        </p>
      )}
    </div>
  );
}
