"use client";

import { type LucideIcon, PencilOff, Smartphone, Users } from "lucide-react";
import { PartNotice } from "../../PartNotice";
import { PlanDialog } from "../day-plan/PlanDialog";
import {
  type Audience,
  audienceLine,
  type Group,
  goesTo,
  people,
  whoMissesIt,
} from "./announcementWords";
import { useGroupCounts } from "./useAnnouncements";
import type { Sending } from "./useSending";

const NONE: readonly Group[] = [];

function Fact({ icon: Icon, words }: { icon: LucideIcon; words: string }) {
  return (
    <li className="flex items-start gap-3">
      <Icon aria-hidden className="mt-0.5 shrink-0 text-brand-muted" size={16} strokeWidth={1.75} />
      <span className="min-w-0">{words}</span>
    </li>
  );
}

/** The last look before travellers get it: how many people, what they read, and that it stays. */
export function SendDialog({
  audience,
  body,
  groups,
  jobCardId,
  sending,
}: {
  audience: Audience;
  body: string;
  groups: readonly Group[];
  jobCardId: string;
  sending: Sending;
}) {
  const { busy, close, confirm, cutOff, open, problem, reach } = sending;
  const byGroup = useGroupCounts(
    jobCardId,
    open && !(audience.group || audience.chosen) ? groups : NONE
  );
  const missing = reach ? whoMissesIt(reach) : null;
  const count = reach?.recipientCount ?? 0;
  return (
    <PlanDialog
      busy={busy}
      closeLabel="Keep writing"
      error={null}
      help={null}
      onClose={close}
      onSubmit={confirm}
      open={open}
      submitDisabled={count === 0}
      submitLabel={count > 0 ? `Send to ${people(count)}` : "Send"}
      title="Send this announcement?"
    >
      <div className="grid gap-4 text-brand-dark text-sm">
        {problem ? (
          <p className="portal-form-alert" role="alert">
            <strong className="font-semibold">Nothing was sent.</strong> {problem}
          </p>
        ) : null}
        {cutOff ? (
          <PartNotice title="You went offline" urgent>
            Keep this page open. It goes out once, as soon as you are back.
          </PartNotice>
        ) : null}
        {reach ? (
          <div>
            <p className="text-pretty font-heading font-semibold text-lg leading-snug">
              {goesTo(reach)}
            </p>
            {missing ? <p className="mt-1 text-pretty text-brand-muted">{missing}</p> : null}
          </div>
        ) : null}
        {/* Long ones scroll here, so the number and the button stay in view. */}
        <section
          aria-label="Message"
          className="max-h-56 overflow-y-auto whitespace-pre-line break-words rounded-[var(--portal-control-radius)] border border-brand-border px-3.5 py-3 focus-visible:outline-2 focus-visible:outline-citius-blue"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a long message scrolls by keyboard.
          tabIndex={0}
        >
          {body}
        </section>
        <ul className="grid gap-2.5">
          <Fact icon={Users} words={audienceLine(audience, count, byGroup)} />
          <Fact
            icon={Smartphone}
            words="It shows under Updates when they open the app, with your name. No phone buzzes."
          />
          <Fact icon={PencilOff} words="It cannot be changed or taken back once sent." />
        </ul>
      </div>
    </PlanDialog>
  );
}
