"use client";

import {
  Building2,
  CalendarDays,
  ChevronRight,
  Compass,
  ImageUp,
  ListChecks,
  type LucideIcon,
  Mail,
  Megaphone,
  MessageSquareText,
  Phone,
} from "lucide-react";
import { fetchOnIntent } from "@/lib/portal/lateCode";
import { PART_CODE } from "./partCode";
import type { PartLine, PartLines } from "./partLines";
import { travellerAppHref } from "./travellerAppAddress";
import { TRAVELLER_APP_PARTS, type TravellerAppPartId } from "./travellerAppParts";
import { followTravellerAppLink } from "./useTravellerAppAddress";

const ICONS = {
  announcements: Megaphone,
  checklist: ListChecks,
  contacts: Phone,
  "day-plan": CalendarDays,
  destination: Compass,
  feedback: MessageSquareText,
  "hotels-flights": Building2,
  invites: Mail,
  photo: ImageUp,
} satisfies Record<TravellerAppPartId, LucideIcon>;

/** Where the part stands. Its place is held while the lines load, and closed when there are none. */
function RowLine({ line }: { line: PartLine | undefined }) {
  return (
    <span className="mt-0.5 block min-h-[1lh] text-pretty text-[length:var(--portal-meta-size)] text-brand-muted leading-snug">
      {line?.text}
    </span>
  );
}

/** The parts of the app. On a phone the list is the page and each row leads on; else it stands beside the part. */
export function PartList({
  current,
  jobCardId,
  lines,
}: {
  current: TravellerAppPartId | null;
  jobCardId: string;
  /** Undefined while they load. Null when the server keeps them from this person. */
  lines: PartLines | null | undefined;
}) {
  return (
    <nav aria-label="Parts of the Traveller app">
      <ul className="max-md:divide-y max-md:divide-brand-border md:-mx-2.5">
        {TRAVELLER_APP_PARTS.map(({ id, title }) => {
          const Icon = ICONS[id];
          const selected = id === current;
          return (
            <li key={id}>
              <a
                {...fetchOnIntent(PART_CODE[id])}
                aria-current={selected ? "page" : undefined}
                className={`portal-press flex min-h-14 items-start gap-3 rounded-lg py-2 max-md:min-h-16 max-md:items-center md:px-2.5 ${selected ? "bg-portal-accent-soft" : "md:hover:bg-brand-light"}`}
                data-part={id}
                href={travellerAppHref(jobCardId, id)}
                onClick={followTravellerAppLink}
              >
                <Icon
                  aria-hidden
                  className={`size-[18px] shrink-0 max-md:size-5 md:mt-0.5 ${selected ? "text-citius-blue" : "text-brand-muted"}`}
                  strokeWidth={1.75}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={`block font-medium text-sm ${selected ? "text-citius-blue" : "text-brand-dark"}`}
                  >
                    {title}
                  </span>
                  {lines === null ? null : <RowLine line={lines?.[id]} />}
                </span>
                {lines?.[id].attention ? (
                  <span className="size-2 shrink-0 rounded-full bg-portal-attention-mark md:mt-1.5">
                    <span className="sr-only">Needs attention</span>
                  </span>
                ) : null}
                <ChevronRight
                  aria-hidden
                  className="shrink-0 self-center text-brand-muted md:hidden"
                  size={18}
                />
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
