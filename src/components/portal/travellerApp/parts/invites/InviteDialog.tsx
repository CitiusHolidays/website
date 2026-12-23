"use client";

import { type LucideIcon, Mail, Unlink } from "lucide-react";
import { travellers } from "@/components/portal/jobCard/inviteStates";
import { PartNotice } from "../../PartNotice";
import { PlanDialog } from "../day-plan/PlanDialog";
import { type Asked, emailButton, leftOutLine, MOST_AT_ONCE, named } from "./inviteWords";
import type { InviteSending } from "./useInviteEmails";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";

function Fact({ icon: Icon, words }: { icon: LucideIcon; words: string }) {
  return (
    <li className="flex items-start gap-3">
      <Icon aria-hidden className="mt-0.5 shrink-0 text-brand-muted" size={16} strokeWidth={1.75} />
      <span className="min-w-0">{words}</span>
    </li>
  );
}

function Who({ asked }: { asked: Asked }) {
  const { later, leftOut, phoneNotes, recipients, replaces } = asked;
  const left = leftOut.reduce((sum, { names }) => sum + names.length, 0);
  return (
    <>
      <div>
        <h3 className="font-semibold">
          {recipients.length > 0
            ? `${travellers(recipients.length)} will be emailed`
            : "Nobody here can be emailed"}
        </h3>
        {recipients.length > 0 ? (
          // A long list scrolls here, so the number and the button stay in view.
          <section
            aria-label="Who will be emailed"
            className="mt-2 max-h-40 overflow-y-auto rounded-[var(--portal-control-radius)] border border-brand-border px-3.5 py-2.5 focus-visible:outline-2 focus-visible:outline-citius-blue"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a long list scrolls by keyboard.
            tabIndex={0}
          >
            <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {recipients.map(({ fullName, travellerId }) => (
                <li className="break-words" key={travellerId}>
                  {fullName}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {later > 0 ? (
          <p className={`mt-1.5 ${META}`}>
            {MOST_AT_ONCE} go at a time. Invite the other {later} after this.
          </p>
        ) : null}
      </div>
      {left > 0 ? (
        <div>
          <h3 className="font-semibold">{travellers(left)} left out</h3>
          <dl className="mt-1 divide-y divide-brand-border">
            {leftOut.map((entry) => {
              const { names, reason } = leftOutLine(entry);
              return (
                <div className="py-2" key={entry.reason}>
                  <dt>{reason}</dt>
                  <dd className={`break-words ${META}`}>{names}</dd>
                </div>
              );
            })}
          </dl>
        </div>
      ) : null}
      {recipients.length > 0 ? (
        <ul className="grid gap-2.5">
          <Fact icon={Mail} words="Each gets their own link. It works once, for up to 30 days." />
          {replaces ? <Fact icon={Unlink} words="A link they already have stops working." /> : null}
        </ul>
      ) : null}
      {phoneNotes.length > 0 ? (
        <p className={`text-pretty ${META}`}>
          No country code on the phone number of {named(phoneNotes)}. The email goes out anyway.
        </p>
      ) : null}
    </>
  );
}

/** The last look before travellers get the email: how many, who is left out, and why. */
export function InviteDialog({ paused, sending }: { paused: boolean; sending: InviteSending }) {
  const { asked, busy, close, confirm, cutOff, open, problem } = sending;
  const count = asked?.recipients.length ?? 0;
  return (
    <PlanDialog
      busy={busy}
      closeLabel="Not now"
      error={null}
      help={null}
      onClose={close}
      onSubmit={confirm}
      open={open}
      submitDisabled={count === 0 || paused}
      submitLabel={emailButton(count)}
      title="Email these invites?"
    >
      <div className="grid gap-5 text-brand-dark text-sm">
        {problem ? (
          <p className="portal-form-alert" role="alert">
            <strong className="font-semibold">Nothing was sent.</strong> {problem}
          </p>
        ) : null}
        {paused ? (
          <PartNotice title="Invite emails are switched off">
            Close this to make links and send them yourself.
          </PartNotice>
        ) : null}
        {cutOff ? (
          <PartNotice title="You went offline" urgent>
            Keep this page open. It goes out once, as soon as you are back.
          </PartNotice>
        ) : null}
        {asked ? <Who asked={asked} /> : null}
      </div>
    </PlanDialog>
  );
}
