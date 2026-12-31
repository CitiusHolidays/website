// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Checkbox } from "@/components/ui/application-checkbox";
import {
  type InviteGroup,
  type InviteTraveller,
  ROWS_SHOWN,
  SEND_WORDS,
  type TravellerId,
  travellers,
} from "./inviteStates";

const META = "text-[length:var(--portal-meta-size)]";
const FADE = "starting:opacity-0 transition-opacity duration-(--portal-t-state)";

export type RowAction = (one: InviteTraveller) => ReactNode;

export interface InviteChoice {
  /** Something can be done for them: an email, or a link. */
  can: (one: InviteTraveller) => boolean;
  chosen: ReadonlySet<TravellerId>;
  set: (ids: readonly TravellerId[], on: boolean) => void;
}

function Count({ attention, count }: { attention: boolean; count: number }) {
  return (
    <span
      className={`flex items-center gap-2 whitespace-nowrap text-sm tabular-nums ${attention ? "font-medium text-portal-attention" : "text-brand-muted"}`}
    >
      {attention ? (
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-portal-attention-mark" />
      ) : null}
      {travellers(count)}
    </span>
  );
}

function Traveller({
  choice,
  onSend,
  one,
  rowAction,
  sendWords,
  ticks,
}: {
  choice: InviteChoice;
  onSend: ((people: readonly InviteTraveller[]) => void) | null;
  one: InviteTraveller;
  rowAction?: RowAction;
  sendWords: string | null;
  /** Someone in the group can be ticked, so every name leaves room for the box. */
  ticks: boolean;
}) {
  return (
    <li className="flex min-h-12 items-center py-0.5 text-sm">
      {choice.can(one) ? (
        <Checkbox
          aria-label={`Select ${one.fullName}`}
          checked={choice.chosen.has(one.travellerId)}
          className="-ml-3 flex size-11 shrink-0 items-center justify-center"
          onCheckedChange={(on) => choice.set([one.travellerId], on)}
        />
      ) : null}
      {ticks && !choice.can(one) ? <span aria-hidden className="w-8 shrink-0" /> : null}
      {/* The state goes under the name where both do not fit, so the name is never cut. */}
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 py-1.5">
        <Link
          className="min-w-0 break-words font-medium text-brand-dark hover:text-citius-blue hover:underline"
          href={`/portal/travellers?open=traveller&id=${encodeURIComponent(one.travellerId)}`}
          prefetch={false}
        >
          {one.fullName}
        </Link>
        <span className={`text-pretty text-brand-muted ${META}`}>{one.words}</span>
      </span>
      {onSend && sendWords && one.canEmail ? (
        <button
          aria-label={`${sendWords}: ${one.fullName}`}
          className="portal-quiet-btn ml-2 pointer-coarse:min-h-11"
          onClick={() => onSend([one])}
          type="button"
        >
          {sendWords}
        </button>
      ) : null}
      {rowAction?.(one)}
    </li>
  );
}

function People({
  choice,
  group,
  id,
  onSend,
  rowAction,
}: {
  choice: InviteChoice;
  group: InviteGroup;
  id: string;
  onSend: ((people: readonly InviteTraveller[]) => void) | null;
  rowAction?: RowAction;
}) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  // The button that showed the rest is gone: its place in the list is the first new name.
  const toFirstNew = useRef(false);
  useEffect(() => {
    if (all && toFirstNew.current) {
      toFirstNew.current = false;
      listRef.current?.children[ROWS_SHOWN]?.querySelector("a")?.focus();
    }
  }, [all]);
  const { people } = group;
  const own = people.filter(choice.can);
  const ticked = own.filter(({ travellerId }) => choice.chosen.has(travellerId)).length;
  const shown = all ? people : people.slice(0, ROWS_SHOWN);
  return (
    <div className="pb-3" id={id}>
      {own.length > 1 ? (
        <Checkbox
          checked={ticked === own.length}
          className="-ml-3 min-h-11 pr-3 text-brand-dark text-sm"
          controlClassName="mx-3"
          indeterminate={ticked > 0 && ticked < own.length}
          onCheckedChange={() => {
            choice.set(
              own.map(({ travellerId }) => travellerId),
              ticked < own.length
            );
            // What was just ticked must be on screen, not behind the button.
            setAll(true);
          }}
        >
          Select {own.length === people.length ? "all" : "the"} {own.length}
          {own.length === people.length ? "" : " who can be invited"}
        </Checkbox>
      ) : null}
      <ul className="divide-y divide-brand-border" ref={listRef}>
        {shown.map((one) => (
          <Traveller
            choice={choice}
            key={one.travellerId}
            one={one}
            onSend={onSend}
            rowAction={rowAction}
            sendWords={group.attention ? SEND_WORDS[group.id] : null}
            ticks={own.length > 0}
          />
        ))}
      </ul>
      {shown.length < people.length ? (
        <button
          className="portal-quiet-btn mt-1 pointer-coarse:min-h-11 text-sm!"
          onClick={() => {
            toFirstNew.current = true;
            setAll(true);
          }}
          type="button"
        >
          Show all {travellers(people.length)}
        </button>
      ) : null}
    </div>
  );
}

/** One group of travellers: how many, what to do about them, and who they are when asked. */
export function InviteGroupRow({
  action,
  arrived,
  choice,
  group,
  line,
  onSend,
  defaultOpen,
  rowAction,
}: {
  /** The one thing to do for the whole group. */
  action: ReactNode;
  /** The group came while the list was open, so it fades in. */
  arrived: boolean;
  choice: InviteChoice;
  group: InviteGroup;
  /** In place of the group's own line while that is not known yet. */
  line?: ReactNode;
  onSend: ((people: readonly InviteTraveller[]) => void) | null;
  defaultOpen: boolean;
  /** At the end of a person's row, where there is something to do for them alone. */
  rowAction?: RowAction;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  const count = group.people.length;
  const some = group.attention && count > 1 ? `See the ${count}` : "See who";
  const seeWords = open ? "Hide" : some;
  return (
    <li className={arrived ? FADE : undefined} data-invite-group={group.id}>
      {/* On a phone the number goes under the words, so the buttons keep the same place. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div className="min-w-0 pt-1 sm:pb-1">
          <p className="font-medium text-brand-dark text-sm">{group.title}</p>
          {(line ?? group.line) ? (
            <div className={`mt-0.5 text-pretty text-brand-muted tabular-nums ${META}`}>
              {line ?? group.line}
            </div>
          ) : null}
        </div>
        <div className="max-sm:col-start-1 max-sm:row-start-2 max-sm:pb-1">
          <Count attention={group.attention} count={count} />
        </div>
        <div className="flex items-center gap-x-1 max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1">
          {action}
          <button
            aria-controls={open ? id : undefined}
            aria-expanded={open}
            className="portal-quiet-btn pointer-coarse:min-h-11"
            onClick={() => setOpen(!open)}
            type="button"
          >
            {seeWords}
            <span className="sr-only">: {group.title}</span>
          </button>
        </div>
      </div>
      {open ? (
        <People choice={choice} group={group} id={id} onSend={onSend} rowAction={rowAction} />
      ) : null}
    </li>
  );
}
