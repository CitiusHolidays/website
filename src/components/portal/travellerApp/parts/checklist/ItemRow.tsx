// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ArrowDown, ArrowUp, ChevronDown, type LucideIcon, Trash2 } from "lucide-react";
import { useId } from "react";
import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { itemLine, sourceRule } from "./checklistWords";
import { fieldKey, type Item, NOTE_LIMIT } from "./itemEdits";

const WHO = [
  { label: "The traveller ticks it", value: "traveller" },
  { label: "Citius confirms it", value: "citius" },
];

function RowButton({
  disabled,
  icon: Icon,
  label,
  name,
  onPress,
}: {
  disabled?: boolean;
  icon: LucideIcon;
  label: string;
  name: string;
  onPress: () => void;
}) {
  return (
    <button
      aria-disabled={disabled || undefined}
      aria-label={`${label}: ${name}`}
      className="portal-quiet-btn mr-0! gap-1.5 text-sm! aria-disabled:cursor-default aria-disabled:opacity-40"
      onClick={disabled ? undefined : onPress}
      type="button"
    >
      <Icon aria-hidden size={16} />
      {label}
    </button>
  );
}

interface RowProps {
  first: boolean;
  item: Item;
  last: boolean;
  onChange: (patch: Partial<Item>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onToggle: () => void;
  open: boolean;
}

const nameOf = ({ title }: Item) => title.trim() || "New item";

/** The item as it reads on the list. It opens and closes the fields under it. */
function ItemSummary({
  fieldsId,
  item,
  onToggle,
  open,
}: Pick<RowProps, "item" | "onToggle" | "open"> & { fieldsId: string }) {
  const words = item.note?.trim();
  return (
    <button
      aria-controls={open ? fieldsId : undefined}
      aria-expanded={open}
      className="portal-press flex min-h-14 w-full items-center gap-3 rounded-md py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2"
      onClick={onToggle}
      type="button"
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span
          className={`block text-sm ${open ? "font-semibold" : "font-medium"} ${item.title.trim() ? "text-brand-dark" : "text-brand-muted"}`}
        >
          {nameOf(item)}
        </span>
        <span className="mt-0.5 block text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {itemLine(item)}
          {words && !open ? <span className="line-clamp-2">{words}</span> : null}
        </span>
      </span>
      <ChevronDown
        aria-hidden
        className={`motion-reduce-spatial shrink-0 text-brand-muted transition-transform duration-[var(--portal-t-state)] ease-[var(--portal-ease-out)] ${open ? "rotate-180" : ""}`}
        size={16}
      />
    </button>
  );
}

function ItemFields({ item, onChange }: Pick<RowProps, "item" | "onChange">) {
  const { dueDate, id, kind, note, source, title } = item;
  return (
    <div className="grid @[28rem]/part:grid-cols-2 grid-cols-1 gap-4">
      <div className="@[28rem]/part:col-span-2">
        <Input
          autoComplete="off"
          fieldKey={fieldKey("title", id)}
          label="Name"
          onChange={(value: string) => onChange({ title: value })}
          required
          value={title}
        />
      </div>
      {source ? (
        <div className="text-sm">
          <p className="font-medium text-brand-dark">Who does it</p>
          <p className="mt-1.5 text-pretty text-brand-muted">{sourceRule(source)}</p>
        </div>
      ) : (
        <Select
          fieldKey={`kind-${id}`}
          label="Who does it"
          onChange={(value: string) =>
            onChange({ kind: value === "citius" ? "citius" : "traveller" })
          }
          options={WHO}
          value={kind}
        />
      )}
      <Input
        fieldKey={fieldKey("dueDate", id)}
        help={
          dueDate ? undefined : "Without a date, everyone who has not done it counts as behind."
        }
        label="Due"
        onChange={(value: string) => onChange({ dueDate: value || null })}
        type="date"
        value={dueDate ?? ""}
      />
      <div className="@[28rem]/part:col-span-2">
        <Textarea
          fieldKey={fieldKey("note", id)}
          help={`${(note ?? "").trim().length} of ${NOTE_LIMIT} characters. Travellers read it under the name.`}
          label="Note"
          onChange={(value: string) => onChange({ note: value })}
          rows={2}
          value={note ?? ""}
        />
      </div>
    </div>
  );
}

/** One item of the list: a line to read, and its fields in the same place once it is opened. */
export function ItemRow({
  first,
  item,
  last,
  onChange,
  onMove,
  onRemove,
  onToggle,
  open,
}: RowProps) {
  const fieldsId = useId();
  const name = nameOf(item);
  return (
    <li
      className={`relative border ${
        open
          ? "z-1 -mx-4 -mt-px rounded-xl border-brand-border bg-white px-4 [&+li]:border-t-transparent"
          : "border-transparent border-x-0 border-t-brand-border bg-white"
      }`}
      data-item-id={item.id}
    >
      <ItemSummary fieldsId={fieldsId} item={item} onToggle={onToggle} open={open} />
      {open ? (
        <div className="pt-1 pb-2" id={fieldsId}>
          <ItemFields item={item} onChange={onChange} />
          <div className="-mx-[0.6rem] mt-2 flex flex-wrap items-center">
            <RowButton icon={Trash2} label="Remove" name={name} onPress={onRemove} />
            <span className="ml-auto flex">
              <RowButton
                disabled={first}
                icon={ArrowUp}
                label="Move up"
                name={name}
                onPress={() => onMove(-1)}
              />
              <RowButton
                disabled={last}
                icon={ArrowDown}
                label="Move down"
                name={name}
                onPress={() => onMove(1)}
              />
            </span>
          </div>
        </div>
      ) : null}
    </li>
  );
}
