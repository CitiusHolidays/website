"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  type NotificationHistoryControl,
  NotificationInbox,
} from "@/components/portal/NotificationInbox";
import { PortalDisclosureRow } from "@/components/portal/PortalDisclosureRow";
import { formatDate } from "@/components/portal/PortalModalForm";
import { recordHrefFor } from "@/lib/portal/notificationPaths";
import { NOTIFICATION_INBOX_PAGE_SIZE } from "@/lib/portal/notificationTargets";
import type { ActivityViewProps, PortalNotificationRow } from "../portalViewTypes";
import { ActivityLogSection } from "./ActivityLogSection";

type EmailDeliveryResult = NonNullable<ActivityViewProps["emailDeliverySummaries"]>;
type EmailDeliverySummary = EmailDeliveryResult["summaries"][number];

/** "Show older updates" stops here; past this the page says it shows the latest updates only. */
const NOTIFICATION_HISTORY_MAX = NOTIFICATION_INBOX_PAGE_SIZE * 5;

const EMAIL_STATUS_MEANINGS = {
  accepted: "The email service took the message. Arrival in the person's mailbox isn't confirmed.",
  exhausted:
    "Couldn't be sent after every automatic retry. The update is still in the person's inbox here.",
  inProgress: "Waiting to be sent.",
  retrying: "A temporary problem. It tries again on its own.",
  skipped:
    "Not sent on purpose, for example because the person no longer has access to the record.",
} as const;

function EmailStatusLegend({ summaries }: { summaries: EmailDeliverySummary[] }) {
  const present = {
    exhausted: summaries.some((summary) => summary.exhausted > 0),
    inProgress: summaries.some((summary) => summary.queued + summary.sending > 0),
    retrying: summaries.some((summary) => summary.retrying > 0),
    skipped: summaries.some((summary) => summary.skipped > 0),
  };
  const rows: [string, string][] = [["Accepted", EMAIL_STATUS_MEANINGS.accepted]];
  if (present.inProgress) {
    rows.push(["In progress", EMAIL_STATUS_MEANINGS.inProgress]);
  }
  if (present.retrying) {
    rows.push(["Retrying", EMAIL_STATUS_MEANINGS.retrying]);
  }
  if (present.exhausted) {
    rows.push(["Need attention", EMAIL_STATUS_MEANINGS.exhausted]);
  }
  if (present.skipped) {
    rows.push(["Skipped", EMAIL_STATUS_MEANINGS.skipped]);
  }
  return (
    <div className="mt-3">
      <h3 className="font-semibold text-brand-dark text-xs">What the counts mean</h3>
      <dl className="mt-2 space-y-2 text-xs leading-5">
        {rows.map(([label, meaning]) => (
          <div key={label}>
            <dt className="inline font-semibold text-brand-dark">{label}: </dt>
            <dd className="inline text-brand-muted">{meaning}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function needsAttentionFirst(summaries: EmailDeliverySummary[]) {
  return summaries
    .map((summary, index) => ({ index, summary }))
    .sort(
      (a, b) =>
        Number(b.summary.exhausted > 0) - Number(a.summary.exhausted > 0) || a.index - b.index
    )
    .map(({ summary }) => summary);
}

interface EmailCount {
  className?: string;
  text: string;
}

function emailCounts(summary: EmailDeliverySummary, complete: boolean): EmailCount[] {
  const inProgress = summary.queued + summary.sending;
  const counts: EmailCount[] = [
    { text: `${summary.total} ${complete ? "total" : "currently counted"}` },
    { text: `${summary.sent} accepted` },
  ];
  if (inProgress > 0) {
    counts.push({ text: `${inProgress} in progress` });
  }
  if (summary.retrying > 0) {
    counts.push({
      className: "font-medium text-portal-attention",
      text: `${summary.retrying} retrying automatically`,
    });
  }
  if (summary.exhausted > 0) {
    counts.push({
      className: "font-medium text-portal-danger",
      text: `${summary.exhausted} need attention`,
    });
  }
  if (summary.skipped > 0) {
    counts.push({ text: `${summary.skipped} skipped` });
  }
  return counts;
}

function EmailDeliveryRow({
  complete,
  summary,
}: {
  complete: boolean;
  summary: EmailDeliverySummary;
}) {
  return (
    <li className="py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        {summary.origin?.opens ? (
          <a
            className="min-w-0 break-words font-medium text-citius-blue text-sm underline-offset-4 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
            href={summary.origin.href}
          >
            {summary.origin.label}
          </a>
        ) : (
          <span className="min-w-0 font-medium text-brand-dark text-sm">
            {summary.origin?.label ?? "Workflow email"}
          </span>
        )}
        <span className="shrink-0 text-brand-muted text-xs tabular-nums">
          {formatDate(summary.updatedAt)}
        </span>
      </div>
      <p className="mt-0.5 flex flex-wrap gap-x-3 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
        {emailCounts(summary, complete).map(({ className, text }) => (
          <span className={className} key={text}>
            {text}
          </span>
        ))}
      </p>
    </li>
  );
}

/**
 * What a closed row must still say: emails that failed for good, and those being tried again. That none
 * failed is said only of whole counts, and of recent emails: the log holds the latest ones.
 */
function EmailTrouble({ delivery }: { delivery: EmailDeliveryResult | undefined }) {
  let exhausted = 0;
  let retrying = 0;
  for (const summary of delivery?.summaries ?? []) {
    exhausted += summary.exhausted;
    retrying += summary.retrying;
  }
  return (
    <span aria-live="polite" className="flex flex-wrap gap-x-3 tabular-nums">
      {exhausted > 0 ? (
        <span className="font-medium text-portal-danger">{exhausted} need attention</span>
      ) : null}
      {exhausted === 0 && delivery?.coverage === "complete" ? (
        <span className="text-brand-muted">No recent email needs attention</span>
      ) : null}
      {retrying > 0 ? (
        <span className="text-brand-muted">{retrying} retrying automatically</span>
      ) : null}
    </span>
  );
}

function EmailDeliveryLog({ delivery }: { delivery: EmailDeliveryResult | undefined }) {
  if (!delivery) {
    return <p className="text-brand-muted text-sm">Loading email delivery…</p>;
  }
  const { coverage, summaries } = delivery;
  if (summaries.length === 0) {
    return <p className="text-brand-muted text-sm">No email delivery events yet.</p>;
  }
  return (
    <>
      <ul className="divide-y divide-brand-border border-brand-border border-y">
        {needsAttentionFirst(summaries).map((summary) => (
          <EmailDeliveryRow
            complete={coverage === "complete"}
            key={summary.eventId}
            summary={summary}
          />
        ))}
      </ul>
      <EmailStatusLegend summaries={summaries} />
    </>
  );
}

/**
 * The email log behind one row. It stands above the notices, because a long list would hide a failure
 * below it, and keeps its height while `delivery` is on its way.
 */
export function EmailDeliveryStatusRegion({
  delivery,
}: {
  delivery: EmailDeliveryResult | undefined;
}) {
  return (
    <PortalDisclosureRow
      aside={<EmailTrouble delivery={delivery} />}
      notice={
        delivery?.coverage === "partial" ? (
          <p className="pb-2.5 text-[length:var(--portal-meta-size)] text-portal-attention">
            Some emails are not counted yet, so these counts are too low. Check back shortly.
          </p>
        ) : null
      }
      title="Notification email delivery"
    >
      <EmailDeliveryLog delivery={delivery} />
    </PortalDisclosureRow>
  );
}

/**
 * Loads older read history on request by raising the inbox limit one page at a time.
 * The first page comes from the workspace; later pages keep the last result on screen
 * while the next one loads. Nothing here marks an update read.
 */
function useNotificationHistory(baseRows: PortalNotificationRow[], baseLoading: boolean) {
  const [limit, setLimit] = useState(NOTIFICATION_INBOX_PAGE_SIZE);
  const [settled, setSettled] = useState<{ limit: number; rows: PortalNotificationRow[] } | null>(
    null
  );
  const extended = useQuery(
    api.crm.activity.listNotifications,
    limit > NOTIFICATION_INBOX_PAGE_SIZE ? { limit } : "skip"
  );
  if (extended !== undefined && (settled?.rows !== extended || settled.limit !== limit)) {
    setSettled({ limit, rows: extended });
  }
  const usingExtended = limit > NOTIFICATION_INBOX_PAGE_SIZE && settled !== null;
  const rows = usingExtended ? settled.rows : baseRows;
  const rowsLimit = usingExtended ? settled.limit : NOTIFICATION_INBOX_PAGE_SIZE;
  const loadingOlder = limit > NOTIFICATION_INBOX_PAGE_SIZE && extended === undefined;
  const mayHaveOlder = !baseLoading && rows.length >= rowsLimit;
  const loadOlder = () => {
    setLimit((current) =>
      Math.min(
        NOTIFICATION_HISTORY_MAX,
        Math.max(current, rowsLimit) + NOTIFICATION_INBOX_PAGE_SIZE
      )
    );
  };
  const history: NotificationHistoryControl = {
    canLoadOlder: mayHaveOlder && rowsLimit < NOTIFICATION_HISTORY_MAX,
    limitReached: mayHaveOlder && rowsLimit >= NOTIFICATION_HISTORY_MAX,
    loadingOlder,
    loadOlder,
    shownCount: rows.length,
  };
  return { history, rows };
}

export function ActivityView({
  access,
  activityLog,
  notifications,
  notificationsLoading = false,
  emailDeliverySummaries,
  markNotificationRead,
  showsEmailDelivery = false,
}: ActivityViewProps) {
  const router = useRouter();
  const { history, rows } = useNotificationHistory(notifications, notificationsLoading);

  const hrefOf = (item: PortalNotificationRow) =>
    recordHrefFor({ ...item, title: item.title ?? "" }, access);
  const handleNotificationClick = (item: PortalNotificationRow) => {
    markNotificationRead({ notificationId: String(item.id) }).catch(() => {
      // Read state is best-effort; the destination remains available.
    });
    const href = hrefOf(item);
    if (href) {
      router.push(href);
    }
  };

  return (
    <div className="space-y-6">
      {showsEmailDelivery ? <EmailDeliveryStatusRegion delivery={emailDeliverySummaries} /> : null}
      <section aria-label="Your notifications">
        <NotificationInbox
          history={history}
          hrefOf={hrefOf}
          items={rows}
          loading={notificationsLoading}
          onActivate={handleNotificationClick}
        />
      </section>
      {activityLog ? <ActivityLogSection log={activityLog} /> : null}
    </div>
  );
}
