// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { X } from "lucide-react";
import { type KeyboardEvent, useId, useRef } from "react";
import { Input, Textarea } from "@/components/portal/PortalModalForm";
import { placeNames } from "./destinationWords";
import type { GuideEditor } from "./guideEditor";
import { charactersLabel, type GuideText, LIMITS, withAdded } from "./guideText";

const CHIP =
  "inline-flex min-h-8 max-w-full items-center rounded-md bg-brand-light pl-2.5 text-brand-dark text-sm pointer-coarse:min-h-11";
const CHIP_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-md text-brand-muted hover:text-brand-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2 pointer-coarse:size-11";
const asName = (word: string) => placeNames([word]);

/** The words that make the CRM suggest this page, each with a way to take it out. */
function PlaceWords({
  editor,
  help,
  text,
}: {
  editor: GuideEditor;
  help: string;
  text: GuideText;
}) {
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const { adding, matches } = text;
  const full = matches.length >= LIMITS.matches;
  const chips = () => [
    ...(boxRef.current?.querySelectorAll<HTMLElement>("button[data-place]") ?? []),
  ];
  const settle = () =>
    editor.change((now) =>
      now.adding.trim() ? { ...now, adding: "", matches: withAdded(now) } : now
    );
  const takeOut = (index: number) => {
    const buttons = chips();
    const next = buttons[index + 1] ?? buttons[index - 1];
    if (next) {
      next.focus();
    } else {
      document.getElementById(id)?.focus();
    }
    editor.change((now) => ({ ...now, matches: now.matches.filter((_, at) => at !== index) }));
  };
  const press = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      settle();
    } else if (event.key === "Backspace" && !adding) {
      // One step to the last place, and its own key takes it out: a held key takes out nothing.
      event.preventDefault();
      chips().at(-1)?.focus();
    }
  };
  return (
    <div className="min-w-0">
      <label className="mb-1.5 block font-medium text-brand-dark text-sm" htmlFor={id}>
        Suggest it for trips to
      </label>
      <div
        className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-[var(--portal-control-radius)] border border-[var(--portal-control-line,var(--color-brand-border))] bg-white px-2 py-1.5 transition-[border-color,box-shadow] duration-(--portal-t-state) has-[input:focus]:border-citius-blue has-[input:focus]:shadow-[0_0_0_2px_var(--portal-accent-soft)]"
        ref={boxRef}
      >
        {matches.map((word, index) => (
          <span className={CHIP} key={word}>
            <span className="wrap-anywhere min-w-0">{asName(word)}</span>
            <button
              aria-label={`Take out ${asName(word)}`}
              className={CHIP_BUTTON}
              data-place=""
              onClick={() => takeOut(index)}
              onKeyDown={(event) => {
                if (!event.repeat && (event.key === "Backspace" || event.key === "Delete")) {
                  event.preventDefault();
                  takeOut(index);
                }
              }}
              type="button"
            >
              <X aria-hidden size={14} />
            </button>
          </span>
        ))}
        <input
          aria-describedby={`${id}-help`}
          autoComplete="off"
          className="min-h-8 pointer-coarse:min-h-11 min-w-32 flex-1 bg-transparent px-1 pointer-coarse:text-base text-brand-dark text-sm outline-none placeholder:text-brand-muted"
          enterKeyHint="done"
          id={id}
          onBlur={settle}
          onChange={({ target }) => {
            const { value } = target;
            editor.change((now) => ({ ...now, adding: value }));
          }}
          onKeyDown={press}
          placeholder={full ? "The list is full" : "Add a place"}
          readOnly={full}
          type="text"
          value={adding}
        />
      </div>
      <p
        className="mt-1.5 text-pretty text-[length:var(--portal-meta-size)] text-brand-muted"
        id={`${id}-help`}
      >
        {help}
      </p>
    </div>
  );
}

/** The page's name, what it opens with, and the trips it is suggested for. */
export function GuideFields({
  editor,
  help,
  messageOf,
  onInside,
  text,
}: {
  editor: GuideEditor;
  /** Under the places: how many, and who uses the page. */
  help: string;
  messageOf: (field: string) => string;
  onInside: (field: string | null) => void;
  text: GuideText;
}) {
  const field = (name: "intro" | "title") => ({
    error: messageOf(name),
    fieldKey: name,
    onBlur: () => onInside(null),
    onChange: (value: string) => editor.change((now) => ({ ...now, [name]: value })),
    onFocus: () => onInside(name),
    value: text[name],
  });
  return (
    <div className="grid @[40rem]/fields:grid-cols-2 grid-cols-1 items-start gap-x-5 gap-y-4">
      <div className="@[40rem]/fields:col-span-2">
        <Input {...field("title")} autoComplete="off" label="Name" required />
      </div>
      <div className="grid min-w-0">
        <Textarea
          {...field("intro")}
          className="portal-field field-sizing-content min-h-27 resize-none"
          help={charactersLabel(text.intro, LIMITS.intro)}
          label="Introduction"
          rows={4}
        />
      </div>
      <PlaceWords editor={editor} help={help} text={text} />
    </div>
  );
}
