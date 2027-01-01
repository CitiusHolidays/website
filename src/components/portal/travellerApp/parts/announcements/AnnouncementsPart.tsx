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
  type Audience,
  appMoment,
  CHOSEN,
  type Group,
  inThousands,
  MESSAGE_LIMIT,
  messageProblem,
  type Person,
  people,
  reachLine,
  refusalOf,
  type SentRow,
  WHOLE_TRIP,
} from "./announcementWords";
import { ChooseTravellers } from "./ChooseTravellers";
import { SendDialog } from "./SendDialog";
import { SentList } from "./SentList";
import { UpdatesScreen } from "./UpdatesScreen";
import {
  type ReachAnswer,
  useGroups,
  usePeople,
  useReach,
  useSentAnnouncements,
} from "./useAnnouncements";
import { useSending } from "./useSending";

const TRIP = "trip";
const BY_NAME = "chosen";
const MOST_TABS = 4;
const NO_GROUPS: Group[] = [];
const NO_PEOPLE: Person[] = [];
const NOBODY: ReadonlySet<string> = new Set();

/** The whole trip, one group or travellers by name. More than a few groups go into a menu. */
function WhoGetsIt({
  groups,
  onChange,
  value,
}: {
  groups: readonly Group[];
  onChange: (value: string) => void;
  value: string;
}) {
  const label = "Who gets it";
  const options = [
    { label: WHOLE_TRIP, value: TRIP },
    ...groups.map(({ code, id }) => ({ label: code, value: id })),
    { label: CHOSEN, value: BY_NAME },
  ];
  return (
    <div>
      <p aria-hidden="true" className="mb-1.5 font-medium text-brand-dark text-sm">
        {label}
      </p>
      {options.length > MOST_TABS ? (
        <Select
          aria-label={label}
          className="portal-field w-full max-w-64"
          onValueChange={onChange}
          options={options}
          value={value}
        />
      ) : (
        <PortalViewToggle fill label={label} onChange={onChange} options={options} value={value} />
      )}
    </div>
  );
}

/** How many people get it, or what has to happen before anyone can. */
function ReachLine({ chosen, reach }: { chosen: Audience["chosen"]; reach: ReachAnswer }) {
  const { jobCardId, page } = usePartPlace();
  if (chosen?.length === 0) {
    return (
      <p className="min-h-11 text-brand-muted text-sm" role="status">
        Tick who gets it.
      </p>
    );
  }
  if (!(reach instanceof Error)) {
    return (
      <div aria-busy={reach ? undefined : true} className="min-h-11 min-w-0" role="status">
        {reach || chosen ? (
          <>
            {/* Those ticked are counted here already; the server adds who has the app. */}
            <p className="font-semibold text-brand-dark text-sm tabular-nums">
              {people(reach?.recipientCount ?? chosen?.length ?? 0)}
            </p>
            <p className="mt-0.5 min-h-4 text-pretty text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {reach ? reachLine(reach) : null}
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
    .filter(
      ({ chosen, travelBatchId }) => !(chosen || travelBatchId) || travelBatchId === group?.id
    )
    .map(({ authorName, body, id, sharedAt }) => ({
      body,
      from: `From ${authorName} · ${appMoment(sharedAt, today)}`,
      id,
    }));
  return draft
    ? [{ body: draft, from: access?.name ? `From ${access.name}` : "", id: "draft" }, ...messages]
    : messages;
}

function phoneCaption(
  draft: string,
  groups: readonly Group[],
  group: Group | null,
  { shown, withManagers: tm }: ReturnType<typeof useSentAnnouncements>
) {
  return [
    draft ? "The first message is not sent yet." : "",
    groups.length > 0 && !group ? "Messages to one group show only on its own phones." : "",
    shown.some(({ chosen }) => chosen)
      ? "Messages to chosen travellers show only on their own phones."
      : "",
    tm ? "Tour managers' messages show here too." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Who gets it, as chosen on the form. Someone ticked who stops travelling is off the list at once. */
function useAudience(jobCardId: string, groups: Group[] | undefined) {
  const [who, setWho] = useState(TRIP);
  /** Kept apart from the list: a group that is removed meanwhile keeps its name in the notice. */
  const [group, setGroup] = useState<Group | null>(null);
  const [ticked, setTicked] = useState(NOBODY);
  const byName = who === BY_NAME;
  const travelling = usePeople(jobCardId, byName);
  const listed = Array.isArray(travelling) ? travelling : NO_PEOPLE;
  const chosen = listed.filter(({ travellerId }) => ticked.has(travellerId));
  const audience: Audience = { chosen: byName ? chosen : null, group };
  return {
    audience,
    choose: (next: string) => {
      setWho(next);
      setGroup(groups?.find(({ id }) => id === next) ?? null);
    },
    clear: () => setTicked(NOBODY),
    // A group that was removed meanwhile must never turn into the whole trip by itself.
    gone: group && groups && !groups.some(({ id }) => id === group.id) ? group : null,
    setTicked,
    ticked,
    travelling,
    who,
  };
}

/** A message from the office to the whole trip, one group or chosen travellers, and the ones already sent. */
export default function AnnouncementsPart() {
  const { jobCardId } = usePartPlace();
  const loadedGroups = useGroups(jobCardId);
  const groups = loadedGroups ?? NO_GROUPS;
  const list = useSentAnnouncements(jobCardId);
  const [text, setText] = useState("");
  const { audience, choose, clear, gone, setTicked, ticked, travelling, who } = useAudience(
    jobCardId,
    loadedGroups
  );
  const { chosen, group } = audience;
  const reach = useReach(jobCardId, audience);
  const startOver = () => {
    setText("");
    clear();
  };
  const sending = useSending({ audience, jobCardId, live: reach, onSent: startOver, text });
  useUnsavedChangesGuard({
    busy: () => sending.busy,
    close: startOver,
    unsaved: text.trim() !== "" || Boolean(chosen?.length),
  });
  const body = text.trim();
  const messages = usePhoneWords(list.shown, group, body);
  const ready = !gone && reach !== undefined && !(reach instanceof Error);
  return (
    <PartFrame
      help="Shows under Updates in the app. A sent message cannot be changed."
      phone={
        <UpdatesScreen caption={phoneCaption(body, groups, group, list)} messages={messages} />
      }
    >
      <PortalForm
        aria-label="New announcement"
        onSubmit={(event) => {
          event.preventDefault();
          sending.ask();
        }}
        problems={() => ({ message: messageProblem(text) })}
        saving={sending.busy}
      >
        <div className="grid gap-4">
          <Textarea
            fieldKey="message"
            help={`${inThousands(body.length)} of ${inThousands(MESSAGE_LIMIT)} characters`}
            label="Message"
            onChange={setText}
            value={text}
          />
          <WhoGetsIt groups={groups} onChange={choose} value={who} />
          {chosen ? (
            <ChooseTravellers
              chosen={chosen}
              groups={groups}
              onChange={setTicked}
              people={travelling}
              ticked={ticked}
            />
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-brand-border border-t pt-4">
            <div
              className={`min-w-0 flex-1 ${gone || reach instanceof Error ? "basis-72" : "basis-44"}`}
            >
              {gone ? (
                <PartNotice title={`${gone.code} is no longer on this trip`} urgent>
                  Choose who gets this. Your text is still here.
                </PartNotice>
              ) : (
                <ReachLine chosen={chosen} reach={reach} />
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
        audience={audience}
        body={body}
        groups={groups}
        jobCardId={jobCardId}
        sending={sending}
      />
    </PartFrame>
  );
}
