// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ChevronRight, type LucideIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Textarea } from "@/components/portal/PortalModalForm";
import type { GuideEditor } from "./guideEditor";
import {
  bodyField,
  charactersLabel,
  type FieldProblem,
  isLinesKind,
  LIMITS,
  type PartKey,
  type SectionKind,
  type SectionText,
  sectionSummary,
  type VisaText,
  visaNeedsCheck,
  visaSummary,
} from "./guideText";
import { SectionLines } from "./SectionLines";
import { SECTION_ICONS, VISA_ICON } from "./sectionIcons";
import { type Checker, useVisaAge, VisaFields } from "./VisaFields";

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
  children,
  icon: Icon,
  onToggle,
  open,
  part,
  summary,
  title,
  wrong,
}: {
  children: ReactNode;
  icon: LucideIcon;
  onToggle: () => void;
  open: boolean;
  part: PartKey;
  summary: string;
  title: string;
  /** What needs someone here. It takes the place of the summary. */
  wrong: string;
}) {
  const id = useId();
  return (
    <li className="border-brand-border border-b" data-section={part}>
      <h3>
        <button
          aria-controls={open ? id : undefined}
          aria-expanded={open}
          className="portal-press grid min-h-11 w-full @[40rem]/fields:grid-cols-[1.125rem_9.25rem_minmax(0,1fr)_1rem] grid-cols-[1.125rem_minmax(0,1fr)_1rem] items-center gap-x-3 gap-y-0.5 rounded-md py-2.5 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2"
          onClick={onToggle}
          type="button"
        >
          <Icon aria-hidden className="text-brand-muted" size={18} strokeWidth={1.75} />
          <span className="wrap-anywhere font-medium text-brand-dark">{title}</span>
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
          {children}
        </div>
      ) : null}
    </li>
  );
}

/** What the closed row asks for, before how old the check is. */
function checkAsked(reworded: boolean, age: number | null) {
  if (reworded) {
    return "Text changed after the check. Was it checked again?";
  }
  return age === null ? "" : `Checked ${age} days ago. Check it again`;
}

/** What travellers need for the visa. A check that is too old asks for a new one. */
function VisaRow({
  checker,
  open,
  wrong,
  ...fields
}: Omit<SectionProps, "section"> & {
  checker: Checker;
  onToggle: () => void;
  open: boolean;
  visa: VisaText;
  wrong: string;
}) {
  const { visa } = fields;
  const age = useVisaAge(visa.checkedOn);
  const reworded = visaNeedsCheck(visa);
  return (
    <SectionRow
      icon={VISA_ICON}
      onToggle={fields.onToggle}
      open={open}
      part="visa"
      summary={visaSummary(visa)}
      title="Visa"
      wrong={wrong || checkAsked(reworded, age)}
    >
      <VisaFields
        age={age}
        checker={checker}
        editor={fields.editor}
        messageOf={fields.messageOf}
        onInside={fields.onInside}
        reworded={reworded}
        visa={visa}
      />
    </SectionRow>
  );
}

/** The visa part and the eight sections of the page, in the order travellers read them. */
export function GuideSections({
  checker,
  editor,
  messageOf,
  onInside,
  onToggle,
  open,
  problems,
  sections,
  visa,
}: Omit<SectionProps, "section"> & {
  checker: Checker;
  onToggle: (part: PartKey) => void;
  open: ReadonlySet<PartKey>;
  problems: readonly FieldProblem[];
  sections: readonly SectionText[];
  visa: VisaText;
}) {
  const wrong = new Map(problems.map(({ message, part }) => [part, message]));
  return (
    <ul className="mt-5 border-brand-border border-t">
      <VisaRow
        checker={checker}
        editor={editor}
        messageOf={messageOf}
        onInside={onInside}
        onToggle={() => onToggle("visa")}
        open={open.has("visa")}
        visa={visa}
        wrong={wrong.get("visa") ?? ""}
      />
      {sections.map((section) => (
        <SectionRow
          icon={SECTION_ICONS[section.kind]}
          key={section.kind}
          onToggle={() => onToggle(section.kind)}
          open={open.has(section.kind)}
          part={section.kind}
          summary={sectionSummary(section)}
          title={section.title}
          wrong={wrong.get(section.kind) ?? ""}
        >
          <SectionFields
            editor={editor}
            messageOf={messageOf}
            onInside={onInside}
            section={section}
          />
        </SectionRow>
      ))}
    </ul>
  );
}
