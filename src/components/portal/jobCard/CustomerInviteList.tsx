// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { INVITE_LIST } from "./focusInviteList";
import { type InviteChoice, InviteGroupRow, type RowAction } from "./InviteGroupRow";
import { InviteLinksPanel } from "./InviteLinksPanel";
import {
  type InviteTraveller,
  inviteGroups,
  inviteTravellers,
  ROWS_SHOWN,
  SEND_WORDS,
  type Skips,
  type TravellerId,
} from "./inviteStates";
import { type AccessChange, TripAccessForm } from "./TripAccessForm";
import { AccessButton, TripAccessGroups } from "./TripAccessGroups";
import { newAccessButton } from "./tripAccessFocus";
import type { CustomerInvites } from "./useCustomerInvites";
import { useInviteLinks } from "./useInviteLinks";
import type { TripAccessRead } from "./useTripAccess";

export interface InviteEmails {
  /** Asks before anything goes out. `sent` runs once it has. */
  ask: (people: readonly InviteTraveller[], sent: () => void) => void;
  /** Null while nobody can be emailed: switched off, refused, or not known yet. */
  skips: Skips | null;
  /** Whether it can be emailed is still being asked. */
  waiting: boolean;
}

const NOBODY: ReadonlySet<TravellerId> = new Set();

function useChoice(people: readonly InviteTraveller[], can: InviteChoice["can"]) {
  const [ticked, setTicked] = useState(NOBODY);
  const picked = people.filter((one) => ticked.has(one.travellerId) && can(one));
  const set: InviteChoice["set"] = (ids, on) =>
    setTicked((now) => {
      const next = new Set(now);
      for (const id of ids) {
        if (on) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });
  return {
    can,
    chosen: new Set(picked.map(({ travellerId }) => travellerId)),
    clear: () => setTicked(NOBODY),
    picked,
    set,
  };
}

/** What to do with everyone ticked, along the bottom of the list while someone is. */
function ChoiceBar({
  canInvite,
  makeLinks,
  making,
  onClear,
  onEmail,
  picked,
}: {
  canInvite: boolean;
  makeLinks: (people: readonly InviteTraveller[]) => void;
  making: boolean;
  onClear: () => void;
  onEmail: () => void;
  picked: readonly InviteTraveller[];
}) {
  const byEmail = picked.filter(({ canEmail }) => canEmail).length;
  const byLink = picked.filter(({ canLink }) => canLink);
  return (
    <div className="sticky bottom-3 z-10 mt-4 flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-brand-border bg-white py-2.5 pr-2.5 pl-4 starting:opacity-0 shadow-portal transition-opacity duration-(--portal-t-state) max-md:w-full">
      <p className="mr-auto font-medium text-brand-dark text-sm tabular-nums" role="status">
        {picked.length} selected
      </p>
      <button
        className="portal-quiet-btn mr-0! pointer-coarse:min-h-11"
        onClick={onClear}
        type="button"
      >
        Clear
      </button>
      <div className="flex gap-2 empty:hidden max-md:w-full max-md:*:flex-1">
        {canInvite && byLink.length > 0 ? (
          <Button
            aria-busy={making || undefined}
            className="portal-small-btn"
            disabled={making}
            onClick={() => makeLinks(byLink)}
            type="button"
          >
            {making ? <Loader2 aria-hidden className="animate-spin" size={15} /> : null}
            Make {byLink.length} {byLink.length === 1 ? "link" : "links"}
          </Button>
        ) : null}
        {byEmail > 0 ? (
          <Button className="portal-small-btn" onClick={onEmail} type="button">
            Email {byEmail}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function QuietAction({ children, onPress }: { children: ReactNode; onPress: () => void }) {
  return (
    <button
      className="portal-quiet-btn mr-0! pointer-coarse:min-h-11"
      onClick={onPress}
      type="button"
    >
      {children}
    </button>
  );
}

const WAITING_LINE = (
  <span aria-hidden className="mt-1.5 mb-0.5 block h-3 w-40 max-w-full rounded bg-brand-dark/5" />
);

/**
 * Where every traveller stands with the customer app, and inviting them: by email where that is
 * possible, or by a link that staff send themselves. Minors get neither: their guardians see them.
 */
export function CustomerInviteList({
  access,
  emails = null,
  invites: { canInvite, rows },
  jobCardId,
}: {
  /** Undefined while it loads. */
  access?: TripAccessRead;
  /** Null where this person cannot email travellers. */
  emails?: InviteEmails | null;
  invites: CustomerInvites;
  jobCardId: string;
}) {
  const skips = emails?.skips ?? null;
  // They have a place of their own below, with who took the trip away and why.
  const shutOut = new Set(
    access?.taken.flatMap(({ travellerId, wrongPerson }) => (wrongPerson ? [] : [travellerId]))
  );
  const people = inviteTravellers(rows, skips).filter(
    ({ travellerId }) => !shutOut.has(travellerId)
  );
  const links = useInviteLinks(jobCardId, rows);
  const choice = useChoice(people, (one) => one.canEmail || (canInvite && one.canLink));
  const makeLinks = async (chosen: readonly InviteTraveller[]) => {
    choice.set(await links.make(chosen), false);
  };
  const send =
    emails && skips
      ? (chosen: readonly InviteTraveller[]) => {
          emails.ask(chosen, choice.clear);
        }
      : null;

  const actionFor = (id: keyof typeof SEND_WORDS, own: readonly InviteTraveller[]) => {
    const words = SEND_WORDS[id];
    if (words && send && own.some(({ canEmail }) => canEmail)) {
      return <QuietAction onPress={() => send(own)}>{words}</QuietAction>;
    }
    const linkable = own.filter(({ canLink }) => canLink);
    // By email they have the main button; without it this is the way to invite them all.
    return id === "open" && canInvite && !(skips || emails?.waiting) && linkable.length > 0 ? (
      <QuietAction onPress={() => makeLinks(linkable)}>
        Make {linkable.length} {linkable.length === 1 ? "link" : "links"}
      </QuietAction>
    ) : null;
  };
  /** `round` makes a fresh form each time; the last one stays drawn while its panel leaves. */
  const [form, setForm] = useState<{
    /** Who had the trip when the form opened. */
    before: TripAccessRead | undefined;
    change: AccessChange;
    open: boolean;
    round: number;
  }>();
  const openForm = (change: AccessChange) =>
    setForm((last) => ({ before: access, change, open: true, round: (last?.round ?? 0) + 1 }));
  const closeForm = () => setForm((last) => last && { ...last, open: false });
  /** The person who was just changed, in their new place, or the list when that is folded away. */
  const focusAfter = (saved: boolean) =>
    saved && form?.before && access
      ? (newAccessButton(form.before, access) ?? document.getElementById(INVITE_LIST))
      : null;
  const takeAwayFrom: RowAction = ({ fullName, travellerId }) => {
    const person = access?.canChange
      ? access.open.find((one) => one.travellerId === travellerId)
      : undefined;
    return person ? (
      <AccessButton
        id={person.tripId}
        name={fullName}
        onPress={() => openForm({ kind: "take", person })}
      >
        Take access away
      </AccessButton>
    ) : null;
  };
  const groups = inviteGroups(people, skips);
  const [atFirst] = useState(() => new Set(groups.map(({ id }) => id)));
  return (
    <>
      <InviteLinksPanel links={links} />
      <ul
        aria-label="Travellers and their invites"
        className="-mt-2 divide-y divide-brand-border outline-none"
        id={INVITE_LIST}
        tabIndex={-1}
      >
        {groups.map((group) => (
          <InviteGroupRow
            action={actionFor(group.id, group.people)}
            arrived={!atFirst.has(group.id)}
            choice={choice}
            defaultOpen={rows.length <= ROWS_SHOWN}
            group={group}
            key={group.id}
            line={group.id === "open" && emails?.waiting ? WAITING_LINE : undefined}
            onSend={send}
            rowAction={takeAwayFrom}
          />
        ))}
      </ul>
      {access ? <TripAccessGroups access={access} onChange={openForm} /> : null}
      {form ? (
        <TripAccessForm
          change={form.change}
          focusAfter={focusAfter}
          key={form.round}
          onClose={closeForm}
          open={form.open}
        />
      ) : null}
      {choice.picked.length > 0 ? (
        <ChoiceBar
          canInvite={canInvite}
          makeLinks={makeLinks}
          making={links.busy}
          onClear={choice.clear}
          onEmail={() => send?.(choice.picked)}
          picked={choice.picked}
        />
      ) : null}
    </>
  );
}
