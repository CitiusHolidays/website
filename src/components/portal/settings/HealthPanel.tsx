"use client";

import { api } from "@convex/_generated/api";
import { useState } from "react";
import { formatDisplayDateTime } from "@/lib/formatDate";
import { useSignedInQuery } from "@/lib/portal/signedInQuery";
import { useMainTablePaging } from "../portalFilterActionsState";
import { LoadingPanel } from "../workspace/portalAdminHelpers";
import { Panel } from "../workspace/portalWorkspaceListUi";
import {
  ANSWER_NAMES,
  answerFigures,
  emailFailureWords,
  emailFigures,
  type Figure,
  type Health,
} from "./healthWords";

/**
 * Settings, Health: how sign-in emails and AI answers went in the last 7 days, for an exact Admin.
 * It shows counts and reasons only, and says Unknown where nothing was recorded.
 */

function Figures({ figures }: { figures: Figure[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
      {figures.map(({ label, value }) => (
        <div className="min-w-0" key={label}>
          <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">{label}</dt>
          <dd className="font-semibold text-base text-brand-dark tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Note({ children }: { children: string }) {
  return <p className="mt-3 text-brand-muted text-sm">{children}</p>;
}

function SignInEmails({ complete, emails }: { complete: boolean; emails: Health["emails"] }) {
  const none = emails.sent + emails.waiting + emails.notSent === 0;
  return (
    <Panel
      subtitle="Password links, email address checks and account closed emails of the last 7 days, for staff and customers."
      title="Sign-in emails"
    >
      <Figures figures={emailFigures(emails)} />
      {none ? <Note>No sign-in email was recorded in the last 7 days.</Note> : null}
      {complete ? null : <Note>There were more. This counts the latest 2,000.</Note>}
      {emails.failures.length > 0 ? (
        <ul className="mt-4">
          {emails.failures.map((failure) => {
            const { advice, title, what } = emailFailureWords(failure);
            return (
              <li
                className="border-brand-border border-t py-3 text-sm"
                key={`${failure.purpose}:${failure.reason}`}
              >
                <p className="flex flex-wrap justify-between gap-x-4 font-medium text-brand-dark">
                  {title}
                  <span className="font-normal text-[length:var(--portal-meta-size)] text-brand-muted">
                    Last {formatDisplayDateTime(failure.lastAt)}
                  </span>
                </p>
                <p className="mt-0.5 text-brand-dark">{what}</p>
                <p className="text-brand-muted">{advice}</p>
              </li>
            );
          })}
        </ul>
      ) : null}
    </Panel>
  );
}

function AiAnswers({ answers, complete }: { answers: Health["answers"]; complete: boolean }) {
  return (
    <Panel
      subtitle="How the two assistants on the website did in the last 7 days. Questions and answers are not kept."
      title="AI answers"
    >
      {answers.map((feature) => (
        <section
          className="border-brand-border border-t py-4 first-of-type:border-t-0 first-of-type:pt-0"
          key={feature.feature}
        >
          <h3 className="mb-2 font-medium text-brand-dark text-sm">
            {ANSWER_NAMES[feature.feature]}
          </h3>
          <Figures figures={answerFigures(feature)} />
          <Note>
            {feature.lastAt === null
              ? "No answer was recorded in the last 7 days."
              : `Last answer ${formatDisplayDateTime(feature.lastAt)}.`}
          </Note>
        </section>
      ))}
      {complete ? null : <Note>There were more. This counts the latest 2,000.</Note>}
    </Panel>
  );
}

export function HealthPanel() {
  const [at] = useState(() => Date.now());
  // The line below a page about loaded records counts the staff list, which is not on this tab.
  useMainTablePaging(true);
  const health = useSignedInQuery(api.crm.health.lastWeek, { at });
  if (!health) {
    return <LoadingPanel />;
  }
  return (
    <div className="space-y-6">
      <SignInEmails complete={health.emailsComplete} emails={health.emails} />
      <AiAnswers answers={health.answers} complete={health.answersComplete} />
    </div>
  );
}
