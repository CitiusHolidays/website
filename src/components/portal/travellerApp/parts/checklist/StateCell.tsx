// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Check } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { formatDisplayDate } from "@/lib/formatDate";
import { whoDoes } from "./checklistWords";
import { canSet, type State, stateWords } from "./gridData";
import type { Item } from "./itemEdits";
import { cellName } from "./useMarks";

const CHOICES: readonly { label: string; state: State }[] = [
  { label: "Done", state: "done" },
  { label: "Not needed", state: "not_needed" },
  { label: "To do", state: "todo" },
];
const CHOICE =
  "flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-medium text-brand-dark text-sm data-[highlighted]:bg-brand-light pointer-coarse:min-h-11";
const CELL =
  "portal-press -mx-2 inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-lg px-2 text-sm hover:bg-brand-dark/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue aria-expanded:bg-brand-dark/5 pointer-coarse:min-h-11 pointer-coarse:min-w-11";

/** A state in words, with a tick or a dot so that colour is never the only sign. */
function StateMark({ words }: { words: string }) {
  if (words === "Done") {
    return (
      <span className="inline-flex items-center gap-2 text-portal-success">
        <Check aria-hidden size={14} strokeWidth={2.25} />
        Done
      </span>
    );
  }
  if (words === "Late") {
    return (
      <span className="inline-flex items-center gap-2 font-medium text-portal-attention">
        <span aria-hidden className="size-1.5 rounded-full bg-portal-attention-mark" />
        Late
      </span>
    );
  }
  return <span className="text-brand-muted">{words}</span>;
}

function sinceWords(item: Item, updatedAt: number | null) {
  return updatedAt ? `${whoDoes(item)}. Set ${formatDisplayDate(updatedAt)}` : whoDoes(item);
}

interface StateCellProps {
  fullName: string;
  item: Item;
  onChoose: (state: State) => void;
  saving: boolean;
  state: State;
  today: string;
  updatedAt: number | null;
}

/**
 * One item of one traveller. A menu is made only for the cell in use: a page of fifty travellers
 * by twelve items has six hundred cells.
 */
export function StateCell(props: StateCellProps) {
  const { fullName, item, saving, state, today } = props;
  const [opened, setOpened] = useState<"by keys" | "by pointer" | null>(null);
  const words = stateWords(item, state, today);
  if (!canSet(item)) {
    return (
      <span className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap text-sm">
        <StateMark words={words} />
      </span>
    );
  }
  if (opened) {
    return (
      <StateMenu
        {...props}
        defaultOpen={opened === "by pointer"}
        onLeave={() => setOpened(null)}
        words={words}
      />
    );
  }
  return (
    <button
      aria-haspopup="menu"
      aria-label={`${words}: ${cellName(item, fullName)}`}
      className={`${CELL} ${saving ? "portal-saving" : ""}`}
      data-state-cell
      onClick={() => setOpened("by pointer")}
      onFocus={({ currentTarget }) => {
        // The keys come here before they open it, so the menu is ready and answers them itself.
        if (currentTarget.matches(":focus-visible")) {
          setOpened("by keys");
        }
      }}
      type="button"
    >
      <StateMark words={words} />
    </button>
  );
}

/** The menu brings a button of its own: the focus that was on the plain cell goes on to it. */
function useKeptFocus(byKeys: boolean) {
  const cellRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (byKeys) {
      cellRef.current?.querySelector("button")?.focus();
    }
  }, [byKeys]);
  return cellRef;
}

function StateMenu({
  defaultOpen,
  fullName,
  item,
  onChoose,
  onLeave,
  saving,
  state,
  updatedAt,
  words,
}: StateCellProps & { defaultOpen: boolean; onLeave: () => void; words: string }) {
  const [open, setOpen] = useState(defaultOpen);
  const cellRef = useKeptFocus(!defaultOpen);
  const name = cellName(item, fullName);
  return (
    <span className="shrink-0" ref={cellRef}>
      <PortalActionMenu
        align="left"
        aria-label={name}
        contentClassName="flex min-w-52 flex-col gap-0.5 p-1.5"
        fitContent
        header={
          <>
            <p className="max-w-64 font-medium text-brand-dark text-sm [overflow-wrap:anywhere]">
              {item.title}
            </p>
            <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
              {sinceWords(item, updatedAt)}
            </p>
          </>
        }
        onOpenChange={setOpen}
        open={open}
        trigger={(trigger) => (
          <button
            {...trigger}
            aria-label={`${words}: ${name}`}
            className={`${CELL} ${saving ? "portal-saving" : ""}`}
            data-state-cell
            onBlur={() => {
              // Focus goes into the menu first; only once it is closed is this a plain cell again.
              if (!open) {
                onLeave();
              }
            }}
            type="button"
          >
            <StateMark words={words} />
          </button>
        )}
      >
        {CHOICES.map((choice) => (
          <button
            aria-current={choice.state === state || undefined}
            className={CHOICE}
            key={choice.state}
            onClick={() => {
              if (choice.state !== state) {
                onChoose(choice.state);
              }
            }}
            type="button"
          >
            <span className="w-4 text-citius-blue">
              {choice.state === state ? <Check aria-hidden size={14} strokeWidth={2.5} /> : null}
            </span>
            {choice.label}
          </button>
        ))}
      </PortalActionMenu>
    </span>
  );
}
