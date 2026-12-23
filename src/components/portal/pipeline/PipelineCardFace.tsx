import { CalendarDays, Clock, type LucideIcon, MapPin, UserRound, Users } from "lucide-react";
import type { ReactNode } from "react";
import { ShortText } from "@/components/portal/ShortText";
import type { PipelineCardFacts } from "./pipelineCards";

function Fact({
  children,
  icon: Icon,
  label,
  missing,
}: {
  children: ReactNode;
  icon: LucideIcon;
  label: string;
  missing?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-start gap-1.5">
      <dt className="mt-[3px] shrink-0 text-brand-muted" title={label}>
        <Icon aria-hidden size={14} />
        <span className="sr-only">{label}</span>
      </dt>
      <dd
        className={`min-w-0 break-words leading-5 ${missing ? "text-brand-muted" : "text-brand-dark"}`}
      >
        {children}
      </dd>
    </div>
  );
}

const SAME_YEAR = /^(\d{2}\/\d{2})\/(\d{4}) – (\d{2}\/\d{2}\/\2)$/;

/** Drops the first year when both dates share it, so the pair fits a narrow column. */
const shortDates = (dates: string) => dates.replace(SAME_YEAR, "$1 – $3");

/** Every fact on its own line, in the owner's order. Nothing is cut, so touch can read it whole. */
function AllFacts({
  dates,
  destination,
  owner,
  pax,
}: Pick<PipelineCardFacts, "dates" | "destination" | "owner" | "pax">) {
  return (
    <dl className="mt-2 grid gap-1 text-[length:var(--portal-meta-size)] tabular-nums">
      <Fact icon={MapPin} label="Destination" missing={!destination}>
        {destination || "TBD"}
      </Fact>
      <Fact icon={CalendarDays} label="Travel dates" missing={!dates}>
        {shortDates(dates) || "TBD"}
      </Fact>
      <Fact icon={Users} label="Pax">
        {pax} pax
      </Fact>
      <Fact icon={UserRound} label="Owner" missing={!owner}>
        {owner || "Unassigned"}
      </Fact>
    </dl>
  );
}

/** The facts one looks for first, in two lines. What is still open is said by the open card. */
function ShortFacts({
  dates,
  datesShort,
  destination,
  destinationShort,
  pax,
}: Pick<PipelineCardFacts, "dates" | "datesShort" | "destination" | "destinationShort" | "pax">) {
  return (
    // Pax brings the dot and hangs it in the gap before it. On a line of its own that is outside: cut off.
    // The room at the end keeps the longest dates whole on a narrow card.
    <dl className="mt-0.5 -mr-3 flex flex-wrap gap-x-3 overflow-x-clip pr-3 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums leading-5">
      {destination ? (
        <div className="min-w-0 basis-full">
          <dt className="sr-only">Destination</dt>
          <dd className="truncate">
            <ShortText full={destination} short={destinationShort} />
          </dd>
        </div>
      ) : null}
      {dates ? (
        <div className="min-w-0">
          <dt className="sr-only">Travel dates</dt>
          <dd>
            <ShortText full={dates} short={datesShort} />
          </dd>
        </div>
      ) : null}
      <div>
        <dt className="sr-only">Pax</dt>
        <dd className="whitespace-nowrap">
          {dates ? (
            <span aria-hidden className="-ml-3 inline-block w-3 text-center">
              ·
            </span>
          ) : null}
          {pax} pax
        </dd>
      </div>
    </dl>
  );
}

function OwnerInitials({ initials, owner }: { initials: string; owner: string }) {
  return owner ? (
    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-citius-blue/10 font-medium text-citius-blue">
      <span aria-hidden>{initials}</span>
      <span className="sr-only">Owner: {owner}</span>
    </span>
  ) : (
    <span>Unassigned</span>
  );
}

/** Always there, so the button after it keeps its place at the end of the row. */
function StageTime({
  detailed,
  pending,
  time,
}: Pick<PipelineCardFacts, "pending" | "time"> & { detailed: boolean }) {
  return (
    <span className="ms-auto inline-flex shrink-0 items-center gap-1 tabular-nums">
      {pending ? "Moving…" : null}
      {time && !pending ? (
        <>
          {detailed ? <Clock aria-hidden size={13} /> : null}
          {time}
          <span className="sr-only"> in this stage</span>
        </>
      ) : null}
    </span>
  );
}

/**
 * What a card says: closed, the facts one looks for first; `detailed`, all of them and the way to
 * move it. No text here is positioned, so the open button behind it takes every press that `mark`,
 * `move` and `toggle` do not.
 */
export function PipelineCardFace({
  client,
  code,
  detailed,
  mark,
  move,
  owner,
  ownerInitials,
  pending,
  time,
  toggle,
  ...facts
}: PipelineCardFacts & {
  detailed: boolean;
  mark?: ReactNode;
  move?: ReactNode;
  toggle: ReactNode;
}) {
  return (
    <>
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          <p
            className={`break-words font-medium text-brand-dark text-sm ${detailed ? "" : "line-clamp-2"}`}
          >
            {client}
          </p>
          {detailed ? (
            <p className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {code || "No query code"}
            </p>
          ) : null}
        </div>
        {mark}
      </div>
      {detailed ? <AllFacts {...facts} owner={owner} /> : <ShortFacts {...facts} />}
      <div className="mt-1 flex min-h-8 items-center gap-1 text-[length:var(--portal-meta-size)] text-brand-muted">
        {/* First for the keyboard, so what it reveals comes after it. */}
        {toggle}
        {detailed ? move : <OwnerInitials initials={ownerInitials} owner={owner} />}
        <StageTime detailed={detailed} pending={pending} time={time} />
      </div>
    </>
  );
}
