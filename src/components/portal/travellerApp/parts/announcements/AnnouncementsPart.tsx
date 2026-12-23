// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PortalForm } from "@/components/portal/PortalForm";
import { Textarea } from "@/components/portal/PortalModalForm";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { Button } from "@/components/ui/application-button";
import { Select } from "@/components/ui/application-select";
import { PartFrame } from "../../PartFrame";
import { PartNotice } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { TravellersSeeTrip } from "../../TravellersSeeTrip";
import {
  appMoment,
  type Group,
  inThousands,
  MESSAGE_LIMIT,
  messageProblem,
  people,
  reachLine,
  refusalOf,
  type SentRow,
  WHOLE_TRIP,
} from "./announcementWords";
import { SendDialog } from "./SendDialog";
import { SentList } from "./SentList";
import { UpdatesScreen } from "./UpdatesScreen";
import { type ReachAnswer, useGroups, useReach, useSentAnnouncements } from "./useAnnouncements";
import { useSending } from "./useSending";

const TRIP = "trip";
const MOST_TABS = 4;
const NO_GROUPS: Group[] = [];

/** The whole trip or one group. More than a few groups go into a menu. */
function WhoGetsIt({
  groups,
  onChange,
  value,
}: {
  groups: readonly Group[];
  onChange: (group: Group | null) => void;
  value: string;
}) {
  const label = "Who gets it";
  const options = [
    { label: WHOLE_TRIP, value: TRIP },
    ...groups.map(({ code, id }) => ({ label: code, value: id })),
  ];
  const choose = (next: string) => onChange(groups.find(({ id }) => id === next) ?? null);
  return (
    <div>
      <p aria-hidden="true" className="mb-1.5 font-medium text-brand-dark text-sm">
        {label}
      </p>
      {options.length > MOST_TABS ? (
        <Select
          aria-label={label}
          className="portal-field w-full max-w-64"
          onValueChange={choose}
          options={options}
          value={value}
        />
      ) : (
        <PortalViewToggle fill label={label} onChange={choose} options={options} value={value} />
      )}
    </div>
  );
}

/** How many people get it, or what has to happen before anyone can. */
function ReachLine({ reach }: { reach: ReachAnswer }) {
  const { jobCardId, page } = usePartPlace();
  if (!(reach instanceof Error)) {
    return (
      <div aria-busy={reach ? undefined : true} className="min-h-11 min-w-0" role="status">
        {reach ? (
          <>
            <p className="font-semibold text-brand-dark text-sm tabular-nums">
              {people(reach.recipientCount)}
            </p>
            <p className="mt-0.5 text-pretty text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {reachLine(reach)}
            </p>
          </>
        ) : (
          <div className="mt-1 h-4 w-28 rounded bg-brand-dark/5" />
        )}
      </div>
    );
  }
  if (refusalOf(reach) === "appOff") {
    return (
      <PartNotice title="Travellers do not see this trip yet">
        {page ? (
          // The switch is on another page here, and leaving would cost the text.
          <TravellersSeeTrip inNotice jobCardId={jobCardId} using={null} />
        ) : (
          "Turn on “Travellers see this trip” under the list, then send this. Your text stays here."
        )}
      </PartNotice>
    );
  }
  return (
    <PartNotice title="The number of people could not be read">
      Your text stays here. If this goes on, open the Job Card again.
    </PartNotice>
  );
}

/** Whose phone is drawn: someone in the chosen group, or for the whole trip what everyone reads. */
function usePhoneWords(rows: readonly SentRow[], group: Group | null, draft: string) {
  const access = usePortalServerAccess();
  const today = useActiveLocalReferenceDate(true);
  const messages = rows
    .filter(({ travelBatchId }) => !travelBatchId || travelBatchId === group?.id)
    .map(({ authorName, body, id, sharedAt }) => ({
      body,
      from: `From ${authorName} · ${appMoment(sharedAt, today)}`,
      id,
    }));
  return draft
    ? [{ body: draft, from: access?.name ? `From ${access.name}` : "", id: "draft" }, ...messages]
    : messages;
}

function phoneCaption(draft: string, groups: readonly Group[], group: Group | null, tm: boolean) {
  return [
    draft ? "The first message is not sent yet." : "",
    groups.length > 0 && !group ? "Messages to one group show only on its own phones." : "",
    tm ? "Tour managers' messages show here too." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** A message from the office to everyone on the trip or to one group, and the ones already sent. */
export default function AnnouncementsPart() {
  const { jobCardId } = usePartPlace();
  const loadedGroups = useGroups(jobCardId);
  const groups = loadedGroups ?? NO_GROUPS;
  const list = useSentAnnouncements(jobCardId);
  const [text, setText] = useState("");
  const [group, setGroup] = useState<Group | null>(null);
  // A group that was removed meanwhile must never turn into the whole trip by itself.
  const gone = group && loadedGroups && !loadedGroups.some(({ id }) => id === group.id);
  const reach = useReach(jobCardId, group?.id ?? null);
  const sending = useSending({
    group,
    jobCardId,
    live: reach,
    onSent: () => setText(""),
    text,
  });
  useUnsavedChangesGuard({
    busy: () => sending.busy,
    close: () => setText(""),
    unsaved: text.trim() !== "",
  });
  const body = text.trim();
  const messages = usePhoneWords(list.shown, group, body);
  const ready = !gone && reach !== undefined && !(reach instanceof Error);
  return (
    <PartFrame
      help="Shows under Updates in the app. A sent message cannot be changed."
      phone={
        <UpdatesScreen
          caption={phoneCaption(body, groups, group, list.withManagers)}
          messages={messages}
        />
      }
    >
      <PortalForm
        aria-label="New announcement"
        onSubmit={(event) => {
          event.preventDefault();
          sending.ask();
        }}
        problems={() => ({ message: messageProblem(text) })}
      >
        <div className="grid gap-4">
          <Textarea
            fieldKey="message"
            help={`${inThousands(body.length)} of ${inThousands(MESSAGE_LIMIT)} characters`}
            label="Message"
            onChange={setText}
            value={text}
          />
          {groups.length > 0 ? (
            <WhoGetsIt groups={groups} onChange={setGroup} value={group?.id ?? TRIP} />
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-brand-border border-t pt-4">
            <div
              className={`min-w-0 flex-1 ${gone || reach instanceof Error ? "basis-72" : "basis-44"}`}
            >
              {gone ? (
                <PartNotice title={`${group.code} is no longer on this trip`} urgent>
                  Choose who gets this. Your text is still here.
                </PartNotice>
              ) : (
                <ReachLine reach={reach} />
              )}
            </div>
            <Button
              className="portal-primary-btn ml-auto disabled:opacity-60"
              disabled={!ready || reach.recipientCount === 0}
              type="submit"
            >
              Check and send
            </Button>
          </div>
        </div>
      </PortalForm>
      <SentList groups={groups} list={list} />
      <SendDialog
        body={body}
        group={group}
        groups={groups}
        jobCardId={jobCardId}
        sending={sending}
      />
    </PartFrame>
  );
}
