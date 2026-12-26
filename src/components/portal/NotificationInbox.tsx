"use client";

import { ArrowUpRight, Bell, Check, ChevronDown } from "lucide-react";
import { type Key, useId, useRef, useState } from "react";
import { ClearNotificationsButton } from "@/components/portal/ClearNotificationsButton";
import { NotificationsLoading } from "@/components/portal/NotificationsLoading";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { Button } from "@/components/ui/application-button";
import { groupByDay, runsByTitle, timeOfDay } from "@/lib/portal/dayGroups";

interface InboxItem {
  body?: string;
  createdAt?: string;
  entityId?: string;
  entityType?: string;
  id: Key;
  readAt?: string | number | null;
  title?: string;
}

/** Where a notice leads, or null when this person has no page for it: then it shows no arrow. */
type HrefOf<T> = (item: T) => string | null;

/** Older read history for the Notifications page. The bell never passes this. */
export interface NotificationHistoryControl {
  canLoadOlder: boolean;
  limitReached: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
  shownCount: number;
}

export function NotificationInbox<T extends InboxItem>({
  compact = false,
  history,
  hrefOf,
  items,
  loading = false,
  now,
  onActivate,
  unreadCount,
}: {
  compact?: boolean;
  history?: NotificationHistoryControl;
  hrefOf: HrefOf<T>;
  items: T[];
  loading?: boolean;
  /** Fixed reference time for tests; defaults to the time the inbox mounted. */
  now?: number;
  onActivate: (item: T) => void;
  /** All this person's unread notices, when more are unread than `items` holds. */
  unreadCount?: number;
}) {
  const filterRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<"unread" | "all">("unread");
  const [mountedAt] = useState(() => Date.now());
  const unread = items.filter((item) => !item.readAt);
  const visible = filter === "unread" ? unread : items;
  const showAll = () => setFilter("all");
  // The button goes once nothing is unread, so the filter beside it takes the focus.
  const focusFilter = () => filterRef.current?.querySelector("button")?.focus();
  return (
    <div aria-busy={loading}>
      <div
        className={`flex flex-wrap items-center justify-between gap-2 ${compact ? "border-brand-border border-b px-4 py-2 sm:px-5" : "mb-4"}`}
        ref={filterRef}
      >
        <PortalViewToggle
          label="Notification filter"
          onChange={setFilter}
          options={[
            { label: `Unread${unread.length > 0 ? ` · ${unread.length}` : ""}`, value: "unread" },
            { label: "All", value: "all" },
          ]}
          value={filter}
        />
        {!loading && (unreadCount ?? unread.length) > 0 ? (
          <ClearNotificationsButton onCleared={focusFilter} />
        ) : null}
      </div>
      <div
        className={
          compact
            ? "max-h-96 overflow-y-auto overscroll-contain"
            : "overflow-hidden rounded-xl border border-brand-border bg-white"
        }
      >
        <NotificationInboxContents
          compact={compact}
          hasItems={items.length > 0}
          hrefOf={hrefOf}
          loading={loading}
          now={now ?? mountedAt}
          onActivate={onActivate}
          showAll={showAll}
          visible={visible}
        />
        {history && filter === "all" && !loading && visible.length > 0 ? (
          <NotificationHistoryFooter history={history} />
        ) : null}
      </div>
    </div>
  );
}

function NotificationHistoryFooter({ history }: { history: NotificationHistoryControl }) {
  if (!(history.canLoadOlder || history.loadingOlder || history.limitReached)) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 border-brand-border border-t px-4 py-4 sm:px-5">
      <span aria-live="polite" className="text-brand-muted text-xs tabular-nums" role="status">
        {history.limitReached
          ? `Showing the latest ${history.shownCount} updates.`
          : `${history.shownCount} updates shown`}
      </span>
      {history.canLoadOlder || history.loadingOlder ? (
        <Button
          aria-busy={history.loadingOlder || undefined}
          className="portal-small-btn bg-white"
          disabled={history.loadingOlder}
          onClick={history.loadOlder}
          type="button"
        >
          {history.loadingOlder ? "Loading older updates…" : "Show older updates"}
        </Button>
      ) : null}
    </div>
  );
}

function InboxTime({
  className,
  item,
  time,
}: {
  className: string;
  item: InboxItem;
  time: string;
}) {
  return (
    <time
      className={`text-brand-muted text-xs tabular-nums ${className}`}
      dateTime={item.createdAt}
    >
      {time}
    </time>
  );
}

/** Blue while something is unread. The words beside it say the same to a screen reader. */
function UnreadDot({ unread }: { unread: boolean }) {
  return (
    <span
      aria-hidden
      className={`mt-1.5 size-1.5 shrink-0 rounded-full ${unread ? "bg-citius-blue" : "bg-transparent"}`}
    />
  );
}

function NotificationInboxRow<T extends InboxItem>({
  compact,
  hrefOf,
  item,
  onActivate,
}: {
  compact: boolean;
  hrefOf: HrefOf<T>;
  item: T;
  onActivate: (item: T) => void;
}) {
  const activate = () => onActivate(item);
  const time = timeOfDay(item.createdAt);
  return (
    <li>
      <Button
        className={`flex w-full items-start gap-3 rounded-none px-4 text-left transition-colors hover:bg-brand-light sm:px-5 ${compact ? "py-4" : "py-2.5"}`}
        onClick={activate}
        type="button"
      >
        <UnreadDot unread={!item.readAt} />
        <span className="sr-only">{item.readAt ? "Read" : "Unread"}</span>
        <span className="min-w-0 flex-1">
          <span
            className={`block text-sm leading-5 ${item.readAt ? "font-medium text-brand-muted" : "font-semibold text-brand-dark"}`}
          >
            {item.title}
          </span>
          <span
            className={`block text-brand-muted ${compact ? "mt-1 text-xs leading-5" : "mt-0.5 text-[length:var(--portal-meta-size)] leading-[1.125rem]"}`}
          >
            {item.body}
          </span>
          {compact && time ? <InboxTime className="mt-2 block" item={item} time={time} /> : null}
        </span>
        {!compact && time ? (
          <InboxTime className="shrink-0 leading-5" item={item} time={time} />
        ) : null}
        {hrefOf(item) ? (
          <ArrowUpRight aria-hidden className="mt-0.5 shrink-0 text-brand-muted" size={15} />
        ) : null}
      </Button>
    </li>
  );
}

/** One notice of an open run. The run's row has said the title, so this says only what differs. */
function NotificationRunItem<T extends InboxItem>({
  hrefOf,
  item,
  onActivate,
}: {
  hrefOf: HrefOf<T>;
  item: T;
  onActivate: (item: T) => void;
}) {
  const activate = () => onActivate(item);
  const time = timeOfDay(item.createdAt);
  return (
    <li>
      <Button
        className="flex min-h-11 w-full items-start gap-3 rounded-none py-2.5 ps-8 pe-4 text-left transition-colors hover:bg-brand-light sm:ps-9.5 sm:pe-5"
        onClick={activate}
        type="button"
      >
        <UnreadDot unread={!item.readAt} />
        <span className="sr-only">{item.readAt ? "Read" : "Unread"}</span>
        <span
          className={`min-w-0 flex-1 text-[length:var(--portal-meta-size)] leading-5 ${item.readAt ? "text-brand-muted" : "text-brand-dark"}`}
        >
          {item.body || item.title}
        </span>
        {time ? <InboxTime className="shrink-0 leading-5" item={item} time={time} /> : null}
        {hrefOf(item) ? (
          <ArrowUpRight aria-hidden className="mt-0.5 shrink-0 text-brand-muted" size={15} />
        ) : null}
      </Button>
    </li>
  );
}

function runReadState(unread: number, count: number) {
  if (unread === 0) {
    return "Read";
  }
  return unread === count ? "Unread" : `${unread} of ${count} unread`;
}

/** The same notice several times in a row, as one row that opens in place. Opening it reads nothing. */
function NotificationRun<T extends InboxItem>({
  hrefOf,
  items,
  onActivate,
  onToggle,
  open,
}: {
  hrefOf: HrefOf<T>;
  items: T[];
  onActivate: (item: T) => void;
  onToggle: (items: T[], open: boolean) => void;
  open: boolean;
}) {
  const listId = useId();
  const [newest] = items;
  if (!newest) {
    return null;
  }
  const unread = items.filter((item) => !item.readAt).length;
  const time = timeOfDay(newest.createdAt);
  const toggle = () => onToggle(items, !open);
  return (
    <li>
      <Button
        aria-controls={open ? listId : undefined}
        aria-expanded={open}
        className="flex min-h-11 w-full items-start gap-3 rounded-none px-4 py-2.5 text-left transition-colors hover:bg-brand-light sm:px-5"
        onClick={toggle}
        type="button"
      >
        <UnreadDot unread={unread > 0} />
        <span className="sr-only">{runReadState(unread, items.length)}</span>
        <span
          className={`min-w-0 flex-1 text-sm leading-5 ${unread > 0 ? "font-semibold text-brand-dark" : "font-medium text-brand-muted"}`}
        >
          {newest.title}{" "}
          <span className="ms-1 font-normal text-brand-muted tabular-nums">
            {items.length}
            <span className="sr-only"> updates</span>
          </span>
        </span>
        {time ? <InboxTime className="shrink-0 leading-5" item={newest} time={time} /> : null}
        <ChevronDown
          aria-hidden
          className={`mt-0.5 shrink-0 text-brand-muted transition-transform duration-150 ease-[var(--portal-ease-out)] [html[data-portal-input=key]_&]:transition-none! ${open ? "rotate-180" : ""}`}
          size={15}
        />
      </Button>
      {open ? (
        <ul aria-label={newest.title} className="pb-1" id={listId}>
          {items.map((item) => (
            <NotificationRunItem
              hrefOf={hrefOf}
              item={item}
              key={item.id}
              onActivate={onActivate}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function NotificationInboxDayGroups<T extends InboxItem>({
  compact,
  hrefOf,
  now,
  onActivate,
  visible,
}: {
  compact: boolean;
  hrefOf: HrefOf<T>;
  now: number;
  onActivate: (item: T) => void;
  visible: T[];
}) {
  const idPrefix = useId();
  // By notice, not by run: a run stays open while a new notice joins it or a read one leaves.
  const [openItems, setOpenItems] = useState<ReadonlySet<Key>>(new Set());
  const toggleRun = (run: T[], open: boolean) => {
    const next = new Set(openItems);
    for (const { id } of run) {
      if (open) {
        next.add(id);
      } else {
        next.delete(id);
      }
    }
    setOpenItems(next);
  };
  const groups = groupByDay(visible, new Date(now));
  return (
    <div>
      {groups.map((group, index) => {
        const headingId = `${idPrefix}-${group.key}`;
        return (
          <div className={index > 0 ? "border-brand-border border-t" : ""} key={group.key}>
            <h3
              className={`px-4 font-semibold text-brand-muted text-xs sm:px-5 ${compact ? "pt-4" : "pt-4 pb-1"}`}
              id={headingId}
            >
              {group.label}
            </h3>
            <ul aria-labelledby={headingId} className="divide-y divide-brand-border">
              {(compact ? group.items.map((item) => [item]) : runsByTitle(group.items)).map(
                (run) => {
                  // The oldest notice names the run: newer ones join in front of it.
                  const oldest = run.at(-1);
                  if (!oldest) {
                    return null;
                  }
                  return run.length > 1 ? (
                    <NotificationRun
                      hrefOf={hrefOf}
                      items={run}
                      key={oldest.id}
                      onActivate={onActivate}
                      onToggle={toggleRun}
                      open={run.some((item) => openItems.has(item.id))}
                    />
                  ) : (
                    <NotificationInboxRow
                      compact={compact}
                      hrefOf={hrefOf}
                      item={oldest}
                      key={oldest.id}
                      onActivate={onActivate}
                    />
                  );
                }
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function NotificationInboxContents<T extends InboxItem>({
  compact,
  hasItems,
  hrefOf,
  loading,
  now,
  onActivate,
  showAll,
  visible,
}: {
  compact: boolean;
  hasItems: boolean;
  hrefOf: HrefOf<T>;
  loading: boolean;
  now: number;
  onActivate: (item: T) => void;
  showAll: () => void;
  visible: T[];
}) {
  if (loading) {
    return <NotificationsLoading />;
  }
  if (visible.length === 0) {
    return (
      <div className={`flex flex-col items-center px-5 text-center ${compact ? "py-10" : "py-16"}`}>
        {hasItems ? (
          <Check aria-hidden className="mb-3 text-brand-muted" size={22} />
        ) : (
          <Bell aria-hidden className="mb-3 text-brand-muted" size={22} />
        )}
        <p className="font-semibold text-brand-dark text-sm">
          {hasItems ? "You're all caught up" : "No notifications yet"}
        </p>
        <p className="mt-1 max-w-64 text-brand-muted text-xs leading-5">
          {hasItems
            ? "No unread notifications."
            : "Your assignments and workflow updates will appear here."}
        </p>
        {hasItems ? (
          <Button
            className="mt-3 min-h-11 text-citius-blue text-sm"
            onClick={showAll}
            type="button"
          >
            View read updates
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <NotificationInboxDayGroups
      compact={compact}
      hrefOf={hrefOf}
      now={now}
      onActivate={onActivate}
      visible={visible}
    />
  );
}
