"use client";

import { JobCardFeedbackLinks } from "@/components/portal/jobCard/JobCardFeedbackLinks";
import type { RecordAction } from "@/components/portal/record/RecordDocument";
import { formatDisplayDate } from "@/lib/formatDate";
import { PartFrame } from "../../PartFrame";
import { PartNotice } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { TravellersSeeTrip } from "../../TravellersSeeTrip";
import { FeedbackScreen } from "./FeedbackScreen";
import {
  answersLine,
  isOpen,
  notesLine,
  type Opening,
  type OwnDay,
  openingLine,
  PHOTOS_LINE,
  phoneCaption,
  QUESTIONS,
  QUESTIONS_LINE,
  reopenLabel,
} from "./feedbackWords";
import { useAnswerCount, useNoteCount, useOpening } from "./useFeedback";
import { useTurnFeedback } from "./useTurnFeedback";

const COUNTING = <span aria-busy="true" className="block h-[1lh] w-40 rounded bg-brand-dark/5" />;

function Fact({ line, title }: { line: string; title: string }) {
  return (
    <div className="py-3">
      <dt className="font-medium text-brand-dark text-sm">{title}</dt>
      <dd className="mt-0.5 text-pretty text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
        {line}
      </dd>
    </div>
  );
}

const daysLine = (days: readonly OwnDay[]) =>
  days.map(({ day, group }) => `${group} on ${formatDisplayDate(day)}`).join(", ");

function turnAction(
  opening: Opening,
  { close, reopen }: Pick<ReturnType<typeof useTurnFeedback>, "close" | "reopen">
): RecordAction {
  // One id for both ways, so the button keeps the focus when it turns.
  return opening.closedAt === null
    ? {
        id: "turn",
        label: isOpen(opening) ? "Close feedback" : "Keep it closed",
        // It asks first, so nothing is on its way while the question is open: no promise, no busy button.
        onSelect: () => {
          close(opening);
        },
      }
    : {
        id: "turn",
        label: reopenLabel(opening),
        onSelect: () => reopen(opening),
        pendingLabel: "Saving…",
      };
}

function Notices({ opening, problem }: { opening: Opening | null; problem: string | null }) {
  const { jobCardId, page } = usePartPlace();
  return (
    <>
      {problem ? (
        <PartNotice title="Nothing was changed" urgent>
          {problem}
        </PartNotice>
      ) : null}
      {opening ? null : (
        <PartNotice title="You cannot open or close feedback here">
          That needs the whole Job Card, not one group of it. What was said can still be read below.
        </PartNotice>
      )}
      {opening && !opening.inApp ? (
        <PartNotice title="Travellers do not see this trip yet">
          {page ? (
            <TravellersSeeTrip inNotice jobCardId={jobCardId} using={null} />
          ) : (
            "Turn on “Travellers see this trip” under the list."
          )}
        </PartNotice>
      ) : null}
    </>
  );
}

/** Whether travellers can send feedback in the app, what they are asked, and where it is read. */
export default function FeedbackPart() {
  const { jobCardId } = usePartPlace();
  const { opening, ownDays } = useOpening(jobCardId);
  const { close, problem, reopen } = useTurnFeedback(jobCardId);
  const answers = useAnswerCount(jobCardId);
  const notes = useNoteCount(jobCardId);
  const help = opening ? openingLine(opening) : "";
  return (
    <PartFrame
      help={opening === undefined ? COUNTING : help}
      phone={
        <FeedbackScreen
          caption={phoneCaption(opening ?? null)}
          questions={opening && isOpen(opening) ? QUESTIONS : null}
        />
      }
      second={opening ? turnAction(opening, { close, reopen }) : null}
    >
      <div className="mb-2 grid gap-3 empty:hidden">
        {opening === undefined ? null : <Notices opening={opening} problem={problem} />}
      </div>
      <dl className="divide-y divide-brand-border border-brand-border border-b">
        {ownDays.length > 0 ? (
          <Fact line={daysLine(ownDays)} title="Last day of each group" />
        ) : null}
        <Fact line={QUESTIONS_LINE} title="What travellers are asked" />
        <Fact line={PHOTOS_LINE} title="Photos" />
      </dl>
      <JobCardFeedbackLinks
        facts={{
          managers: notes ? notesLine(notes) : COUNTING,
          travellers: answers ? answersLine(answers) : COUNTING,
        }}
        jobCardId={jobCardId}
      />
    </PartFrame>
  );
}
