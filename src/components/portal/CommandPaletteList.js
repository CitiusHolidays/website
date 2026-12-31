"use client";

import {
  Bookmark,
  Clock,
  Columns3,
  CornerDownLeft,
  FilterX,
  Navigation,
  Plus,
  Star,
} from "lucide-react";
import { createElement, useEffect, useId, useRef } from "react";

const COMMAND_ICONS = {
  Bookmark,
  Clock,
  Columns3,
  FilterX,
  Navigation,
  Plus,
  Star,
};

function groupCommands(commands) {
  const groups = [];
  for (const command of commands) {
    const last = groups.at(-1);
    if (last?.label === command.group) {
      last.items.push(command);
    } else {
      groups.push({ items: [command], label: command.group });
    }
  }
  return groups;
}

function CommandPaletteIcon({ name }) {
  const IconComponent = COMMAND_ICONS[name] ?? Navigation;
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-light/80 text-brand-muted group-data-[selected=true]:bg-citius-blue/12 group-data-[selected=true]:text-citius-blue"
    >
      {createElement(IconComponent, { size: 15, strokeWidth: 2 })}
    </span>
  );
}

function CommandPaletteItem({ command, id, onPick, onRun, scrolledTo, selected, startsGroup }) {
  const itemRef = useRef(null);
  useEffect(() => {
    if (scrolledTo) {
      // The first command brings its group's name into view with it.
      const item = itemRef.current;
      const heading = startsGroup ? item?.parentElement?.previousElementSibling : null;
      heading?.scrollIntoView({ block: "nearest" });
      item?.scrollIntoView({ block: "nearest" });
    }
  }, [scrolledTo, startsGroup]);

  return (
    <div
      aria-selected={selected}
      className="group relative w-full cursor-default rounded-lg px-2 py-1.5 text-left text-brand-dark outline-none hover:bg-brand-light/70 data-[selected=true]:bg-citius-blue/8"
      data-selected={selected}
      id={id}
      onAuxClick={(event) => {
        if (event.button === 1) {
          onRun(command, true);
        }
      }}
      onClick={(event) => onRun(command, event.metaKey || event.ctrlKey || event.shiftKey)}
      onPointerMove={selected ? undefined : () => onPick(command)}
      ref={itemRef}
      role="option"
      tabIndex={-1}
    >
      <span className="pointer-events-none absolute inset-y-1 left-0 hidden w-0.5 rounded-full bg-citius-blue group-data-[selected=true]:block" />
      <div className="relative flex items-center gap-3">
        <CommandPaletteIcon name={command.icon} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <span className="truncate font-medium font-sans text-sm">{command.label}</span>
            <kbd className="hidden shrink-0 items-center gap-0.5 rounded border border-brand-border/80 bg-white/90 px-1.5 py-0.5 font-medium font-sans text-[10px] text-brand-muted group-data-[selected=true]:sm:inline-flex">
              <CornerDownLeft aria-hidden size={10} />
            </kbd>
          </div>
          {command.subtitle ? (
            <p className="mt-0.5 truncate font-sans text-brand-muted text-xs">{command.subtitle}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The palette's commands under their groups. The text box keeps the focus; `active` is what Enter runs. */
export function CommandPaletteList({ active, commands, onPick, onRun, optionId, scrollToActive }) {
  const listId = useId();
  const headingId = (group) => `${listId}-${group.label.replaceAll(" ", "-")}`;
  if (commands.length === 0) {
    return (
      <div className="px-3 py-6 text-center font-sans text-brand-muted text-sm" role="presentation">
        No matching commands
      </div>
    );
  }
  return groupCommands(commands).map((group) => (
    <div className="mb-1 last:mb-0" key={group.label} role="presentation">
      <div
        aria-hidden
        className="px-3 pt-2 pb-1 font-sans font-semibold text-[10px] text-brand-muted uppercase tracking-wide"
        id={headingId(group)}
      >
        {group.label}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: options are grouped by role inside a listbox. */}
      <div aria-labelledby={headingId(group)} className="space-y-0.5" role="group">
        {group.items.map((command, index) => (
          <CommandPaletteItem
            command={command}
            id={optionId(command)}
            key={command.id}
            onPick={onPick}
            onRun={onRun}
            scrolledTo={scrollToActive && command === active}
            selected={command === active}
            startsGroup={index === 0}
          />
        ))}
      </div>
    </div>
  ));
}
