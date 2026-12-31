"use client";

import { ArrowDown, ChevronDown } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/application-button";
import { dayLabel, needsWidth, planAt, stopsOf, titleTraits } from "@/lib/account/dayPlan";
import { useLocalClock } from "@/lib/account/useLocalClock";
import { formatCount } from "@/lib/countMessage";

/**
 * The day plan as the Arrival Pack sets it, made for a screen: large day numbers on hairlines under one
 * heavy orange line. On the trip the page opens at today, on the dark ground of the Account, and the
 * days that are over fold away above it.
 */

/** Poppins as the pack sets it. Indian scripts keep their own spacing and height. */
export function planTitleClass(title, { long, short }) {
  const { isIndian, isLong } = titleTraits(title);
  const tight = isLong ? "leading-[1.4] tracking-[-0.015em]" : "leading-tight tracking-[-0.025em]";
  return `font-heading font-semibold text-balance [overflow-wrap:anywhere] ${isLong ? long : short} ${
    isIndian ? "leading-[1.4] tracking-normal" : tight
  }`;
}

export const PLAN_LINK =
  "account-focus inline-flex min-h-11 items-center gap-2 font-semibold text-[var(--account-blue)] text-sm underline decoration-1 underline-offset-4";

const TODAY_ROW =
  "-mx-5 bg-[var(--account-night)] px-5 py-5 text-white sm:-mx-6 sm:rounded-2xl sm:px-6 sm:py-7";
const PLAIN_ROW = "border-[var(--account-border)] border-b py-5 last:border-b-0";

function DayNumber({ day, isToday, isTitle, level }) {
  const { isWide, number, word } = dayLabel(day);
  const Tag = isTitle ? `h${level}` : "p";
  const color = isToday ? "text-[var(--account-gold-on-night)]" : "text-[var(--account-blue)]";
  if (!number) {
    return <Tag className={`font-heading font-semibold text-lg leading-snug ${color}`}>{day}</Tag>;
  }
  return (
    <Tag
      className={`font-heading font-semibold tabular-nums leading-none tracking-[-0.05em] ${color} ${
        isWide ? "whitespace-nowrap text-3xl" : "@2xl:text-[2.6rem] text-4xl"
      }`}
    >
      <span className="sr-only">{word}</span>
      {number}
    </Tag>
  );
}

function Stops({ isToday, nextStop, stops }) {
  // Stops with a time line up in a list, and other words stand between such lists as they were written.
  const groups = [];
  for (const [index, stop] of stops.entries()) {
    const last = groups.at(-1);
    const item = { ...stop, index, isNext: index === nextStop };
    if (stop.time && last?.isTimed) {
      last.items.push(item);
    } else {
      groups.push({ isTimed: Boolean(stop.time), items: [item], key: index });
    }
  }
  const time = isToday ? "text-white" : "text-[var(--account-night)]";
  return groups.map(({ isTimed, items, key }) =>
    isTimed ? (
      <ul className="grid gap-2" key={key}>
        {items.map(({ index, isNext, text, time: at }) => (
          <li
            className={`grid grid-cols-[6.25rem_minmax(0,1fr)] items-baseline @2xl:gap-x-6 gap-x-4 ${
              isNext ? "py-1 font-semibold text-lg text-white leading-snug" : ""
            }`}
            key={index}
          >
            <span
              className={`whitespace-nowrap font-semibold tabular-nums ${
                isNext ? "text-[var(--account-gold-on-night)] tracking-[-0.03em]" : time
              }`}
            >
              {at}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {isNext ? <span className="text-[var(--account-gold-on-night)]">Next: </span> : null}
              {text}
            </span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-pretty [overflow-wrap:anywhere]" key={key}>
        {items[0].text}
      </p>
    )
  );
}

function Day({ isStacked, isToday, level, nextStop, packDay }) {
  const { date, day, details, title } = packDay;
  const quiet = `text-sm leading-normal ${isToday ? "text-white/80" : "text-[var(--account-muted)]"}`;
  const Title = `h${level}`;
  return (
    <li
      aria-current={isToday ? "date" : undefined}
      className={`grid @2xl:grid-cols-[8.5rem_minmax(0,1fr)] items-baseline gap-x-6 gap-y-3 ${
        isStacked ? "" : "grid-cols-[3.75rem_minmax(0,1fr)]"
      } ${isToday ? TODAY_ROW : PLAIN_ROW}`}
    >
      <div
        className={
          isStacked
            ? "@2xl:block flex flex-wrap items-baseline gap-x-5 gap-y-1 @2xl:space-y-2"
            : "space-y-2"
        }
      >
        <DayNumber day={day} isTitle={!title} isToday={isToday} level={level} />
        {isToday ? <p className="font-semibold text-white leading-snug">Today</p> : null}
        {date ? <p className={quiet}>{date}</p> : null}
      </div>
      <div
        className={`grid max-w-[42rem] gap-2 leading-relaxed ${
          isToday ? "text-white/90" : "text-[var(--account-ink)]"
        }`}
      >
        {title ? (
          <Title
            className={`${isToday ? "text-white" : "text-[var(--account-night)]"} ${planTitleClass(
              title,
              { long: "text-lg", short: "@2xl:text-[1.6rem] text-[1.35rem]" }
            )}`}
          >
            {title}
          </Title>
        ) : null}
        <Stops isToday={isToday} nextStop={nextStop} stops={stopsOf(packDay)} />
        {details.length > 0 ? <p className={quiet}>{details.join("\u00a0\u00b7 ")}</p> : null}
      </div>
    </li>
  );
}

/** Not a link to "#": that adds an entry to the browser's history, and Back then reloads the page. */
function goToTarget(event) {
  const target = document.getElementById(event.currentTarget.dataset.target);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ behavior: "instant", block: "start" });
}

/**
 * `level` is that of the plan's own heading; its days are one below. With `recordId` a narrow page
 * gets a way past the days to what stands after them. A trip that is not `isTaken` has no today.
 */
export function DayPlan({
  children,
  days,
  endDate,
  isLead = true,
  isTaken = true,
  level = 3,
  planText,
  recordId,
  referenceNow,
  startDate,
}) {
  const headingId = useId();
  const clock = useLocalClock(referenceNow);
  const { coming, earlier, nextStop, today } = planAt(
    days,
    { endDate, startDate },
    isTaken ? clock : ""
  );
  const isStacked = days.some(needsWidth);
  const Heading = `h${level}`;
  const rows = (list, todayIndex) => (
    <ol>
      {list.map((packDay, index) => (
        <Day
          isStacked={isStacked}
          isToday={index === todayIndex}
          key={days.indexOf(packDay)}
          level={level + 1}
          nextStop={index === todayIndex ? nextStop : -1}
          packDay={packDay}
        />
      ))}
    </ol>
  );
  return (
    <section
      aria-labelledby={headingId}
      className={`@container min-w-0 ${
        isLead ? "border-[var(--account-gold-on-night)] border-t-8 pt-5" : ""
      }`}
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-5">
        <Heading
          className={
            isLead
              ? "font-heading font-semibold text-2xl text-[var(--account-night)] leading-tight tracking-[-0.025em]"
              : "sr-only"
          }
          id={headingId}
        >
          Day by day
        </Heading>
        {recordId ? (
          <Button
            className={`lg:hidden ${PLAN_LINK}`}
            data-target={recordId}
            onClick={goToTarget}
            surface="account"
            type="button"
          >
            Trip record
            <ArrowDown aria-hidden="true" className="shrink-0" size={16} />
          </Button>
        ) : null}
      </div>
      {earlier.length > 0 ? (
        <details className="group mb-3">
          <summary
            className={`cursor-pointer list-none [&::-webkit-details-marker]:hidden ${PLAN_LINK}`}
          >
            {formatCount(earlier.length, "earlier day")}
            <ChevronDown
              aria-hidden="true"
              className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              size={16}
            />
          </summary>
          {rows(earlier, -1)}
        </details>
      ) : null}
      {days.length > 0 ? rows(coming, today) : null}
      {planText ? (
        <div className="max-w-[42rem] whitespace-pre-wrap pt-4 text-[var(--account-night)] leading-[1.7] [overflow-wrap:anywhere]">
          {planText}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** The first days in short, beside the picture of a booked trip. */
export function DayPlanPreview({ days }) {
  return (
    <ol className="mt-6 flex-1 border-[var(--account-gold-on-night)] border-t-4">
      {days.map((packDay) => {
        const { day, details, text, title } = packDay;
        const { isWide, number, word } = dayLabel(day);
        return (
          <li
            className={`grid items-baseline gap-x-4 border-[var(--account-border)] border-b py-3.5 last:border-b-0 ${
              isWide ? "grid-cols-[4.5rem_minmax(0,1fr)]" : "grid-cols-[2.25rem_minmax(0,1fr)]"
            }`}
            key={days.indexOf(packDay)}
          >
            <p
              className={`font-heading font-semibold text-[var(--account-blue)] tabular-nums leading-none ${isWide ? "text-base" : "text-2xl"}`}
            >
              <span className="sr-only">{number ? word : ""}</span>
              {number || day}
            </p>
            <div className="min-w-0">
              <p className="font-heading font-semibold text-[var(--account-night)] leading-snug [overflow-wrap:anywhere]">
                {title}
              </p>
              <p className="mt-0.5 line-clamp-2 text-[var(--account-muted)] text-sm leading-normal">
                {text || details[0] || "Details to follow"}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
