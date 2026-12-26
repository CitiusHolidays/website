// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ChevronRight } from "lucide-react";
import { useId } from "react";
import { Textarea } from "@/components/portal/PortalModalForm";
import type { GuideEditor } from "./guideEditor";
import {
  bodyField,
  charactersLabel,
  type FieldProblem,
  isLinesKind,
  LIMITS,
  type SectionKind,
  type SectionText,
  sectionSummary,
} from "./guideText";
import { SectionLines } from "./SectionLines";
import { SECTION_ICONS } from "./sectionIcons";

const NOTE_LABELS = new Map<SectionKind, string>([
  ["emergencyNumbers", "Note above the numbers"],
  ["places", "Note above the places"],
  ["usefulWords", "Note above the words"],
]);

interface SectionProps {
  editor: GuideEditor;
  messageOf: (field: string) => string;
  onInside: (field: string | null) => void;
  section: SectionText;
}

function SectionFields({ editor, messageOf, onInside, section }: SectionProps) {
  const { body, kind } = section;
  const field = bodyField(kind);
  const note = NOTE_LABELS.get(kind);
  return (
    <>
      <Textarea
        className={`portal-field field-sizing-content resize-none ${note ? "min-h-11" : "min-h-22"}`}
        error={messageOf(field)}
        fieldKey={field}
        help={note && !body ? "Optional" : charactersLabel(body, LIMITS.body)}
        label={note ?? "What travellers read"}
        onBlur={() => onInside(null)}
        onChange={(value: string) =>
          editor.change((now) => ({
            ...now,
            sections: now.sections.map((one) =>
              one.kind === kind ? { ...one, body: value } : one
            ),
          }))
        }
        onFocus={() => onInside(field)}
        rows={note ? 1 : 3}
        value={body}
      />
      {isLinesKind(kind) ? (
        <SectionLines
          editor={editor}
          messageOf={messageOf}
          onInside={onInside}
          section={{ ...section, kind }}
        />
      ) : null}
    </>
  );
}

/** One section: a line to read, and its fields in the same place once it is opened. */
function SectionRow({
  onToggle,
  open,
  wrong,
  ...fields
}: SectionProps & { onToggle: () => void; open: boolean; wrong: string }) {
  const id = useId();
  const { section } = fields;
  const Icon = SECTION_ICONS[section.kind];
  const summary = sectionSummary(section);
  return (
    <li className="border-brand-border border-b" data-section={section.kind}>
      <h3>
        <button
          aria-controls={open ? id : undefined}
          aria-expanded={open}
          className="portal-press grid min-h-11 w-full @[40rem]/fields:grid-cols-[1.125rem_9.25rem_minmax(0,1fr)_1rem] grid-cols-[1.125rem_minmax(0,1fr)_1rem] items-center gap-x-3 gap-y-0.5 rounded-md py-2.5 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2"
          onClick={onToggle}
          type="button"
        >
          <Icon aria-hidden className="text-brand-muted" size={18} strokeWidth={1.75} />
          <span className="wrap-anywhere font-medium text-brand-dark">{section.title}</span>
          <span
            className={`@max-[40rem]/fields:order-last @max-[40rem]/fields:col-start-2 @max-[40rem]/fields:line-clamp-2 @[40rem]/fields:truncate ${wrong ? "text-portal-attention" : "text-brand-muted"} ${open ? "@max-[40rem]/fields:hidden" : ""}`}
          >
            {open ? null : wrong || summary || "Empty, so travellers do not see it"}
          </span>
          <ChevronRight
            aria-hidden
            className={`motion-reduce-spatial text-brand-muted in-data-[portal-input=key]:transition-none transition-transform duration-(--portal-t-state) ease-(--portal-ease-out) ${open ? "rotate-90" : ""}`}
            size={16}
          />
        </button>
      </h3>
      {open ? (
        <div className="pt-1 pb-5" id={id}>
          <SectionFields {...fields} />
        </div>
      ) : null}
    </li>
  );
}

/** The eight sections of the page, in the order travellers read them. */
export function GuideSections({
  editor,
  messageOf,
  onInside,
  onToggle,
  open,
  problems,
  sections,
}: Omit<SectionProps, "section"> & {
  onToggle: (kind: SectionKind) => void;
  open: ReadonlySet<SectionKind>;
  problems: readonly FieldProblem[];
  sections: readonly SectionText[];
}) {
  const wrong = new Map(problems.map(({ message, part }) => [part, message]));
  return (
    <ul className="mt-5 border-brand-border border-t">
      {sections.map((section) => (
        <SectionRow
          editor={editor}
          key={section.kind}
          messageOf={messageOf}
          onInside={onInside}
          onToggle={() => onToggle(section.kind)}
          open={open.has(section.kind)}
          section={section}
          wrong={wrong.get(section.kind) ?? ""}
        />
      ))}
    </ul>
  );
}
