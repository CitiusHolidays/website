import Link from "next/link";
import type { ReactNode } from "react";

const ROWS = [
  {
    help: "What travellers answered in the app or through a feedback link",
    title: "Traveller feedback",
    view: "travellers",
  },
  {
    help: "Written by operations or the tour manager after the trip",
    title: "Internal tour report",
    view: "report",
  },
  {
    help: "Comments and photos from the team and tour managers",
    title: "Earlier team notes",
    view: "managers",
  },
] as const;

type FeedbackView = (typeof ROWS)[number]["view"];

/** Where one trip's feedback is read: each kind opens in Post-tour feedback. */
export function JobCardFeedbackLinks({
  facts = {},
  jobCardId,
}: {
  /** What is known about a kind, in place of its help. */
  facts?: Partial<Record<FeedbackView, ReactNode>>;
  jobCardId: string;
}) {
  return (
    <ul className="divide-y divide-brand-border">
      {ROWS.map(({ help, title, view }) => (
        <li className="flex items-center justify-between gap-4 py-3" key={view}>
          <div className="min-w-0">
            <p className="font-medium text-brand-dark text-sm">{title}</p>
            <div className="mt-0.5 text-pretty text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {facts[view] ?? help}
            </div>
          </div>
          <Link
            aria-label={`Read ${title.toLowerCase()}`}
            className="portal-quiet-btn"
            href={`/portal/post-tour-feedback?jobCardId=${encodeURIComponent(jobCardId)}&view=${view}`}
            prefetch={false}
          >
            Read
          </Link>
        </li>
      ))}
    </ul>
  );
}
