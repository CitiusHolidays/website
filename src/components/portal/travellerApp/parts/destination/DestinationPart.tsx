// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  DESTINATION_PAGES,
  guideHref,
  tripsLabel,
} from "@/components/portal/destinations/destinationWords";
import { GuidePhoto } from "@/components/portal/destinations/GuidePhoto";
import type { RecordAction } from "@/components/portal/record/RecordDocument";
import { leavePageFor } from "@/lib/portal/pageLeave";
import { PartFrame } from "../../PartFrame";
import { PartNotice, PartWaiting } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { WayLink } from "../hotels-flights/WayLink";
import { ChooseDialog, useChoose } from "./ChooseDialog";
import { DestinationScreen } from "./DestinationScreen";
import { SacredPlaces } from "./SacredPlaces";
import { TripNoteForm } from "./TripNoteForm";
import { useLanding } from "./useLanding";
import { type TripNote, useTripNote } from "./useTripNote";
import { type TripPage, useTripPage } from "./useTripPage";

const HELP = "Shared by the trips that go there. The note is for this trip only.";

const titleOf = ({ choices }: TripPage, id: string | null) =>
  choices.find((choice) => choice.id === id)?.title ?? "";

/** Why this page, and who else reads it. */
function chosenWords({ chosenId, page, suggestedId }: TripPage, destination: string) {
  const reason =
    chosenId === suggestedId && destination
      ? `Suggested because this trip goes to ${destination}. `
      : "";
  const trips = page ?? { tripCount: 0 };
  return `${reason}Used by ${trips.tripCount === 1 ? "this trip only" : tripsLabel(trips)}.`;
}

function ChosenPage({
  destination,
  onChange,
  trip,
}: {
  destination: string;
  onChange: () => void;
  trip: TripPage;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <GuidePhoto photo={trip.page?.photo ?? null} size="medium" />
      <div className="min-w-0 flex-1 basis-40">
        <p className="wrap-anywhere font-medium text-brand-dark text-sm">
          {titleOf(trip, trip.chosenId)}
        </p>
        <p className="text-pretty text-[length:var(--portal-meta-size)] text-brand-muted">
          {chosenWords(trip, destination)}
        </p>
      </div>
      <button
        aria-label="Change the destination page"
        className="portal-quiet-btn -mr-2.5"
        data-change-page
        onClick={onChange}
        type="button"
      >
        Change
      </button>
    </div>
  );
}

/** Nothing chosen yet: what fits, or where a page is written. */
function NoPage({
  destination,
  problem,
  trip,
}: {
  destination: string;
  problem: string | null;
  trip: TripPage;
}) {
  const suggested = titleOf(trip, trip.suggestedId);
  let words = "None of the pages is about this place yet. ";
  if (suggested) {
    words = `${suggested} is suggested because this trip goes to ${destination}.`;
  } else if (trip.choices.length === 0) {
    words = "There are no destination pages yet. ";
  }
  return (
    <div className="max-w-prose text-pretty text-sm">
      <p className="font-medium text-brand-dark">
        Travellers read nothing about {destination || "where they are going"} yet.
      </p>
      <p className="mt-0.5 text-brand-muted">
        {words}
        {suggested ? null : <WayLink href={DESTINATION_PAGES}>Write one</WayLink>}
      </p>
      {problem ? (
        <p className="mt-2 text-portal-danger" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function phoneCaption({ chosenId, page }: TripPage, noteChanged: boolean) {
  if (!chosenId) {
    return "Travellers have no such screen until a page is chosen.";
  }
  if (!page?.published) {
    return "Travellers have no such screen until the page is published.";
  }
  return noteChanged ? "The note is not saved yet." : undefined;
}

/** The traveller's screen, with the note as it is typed. */
function TripPhone({ note, trip }: { note: TripNote; trip: TripPage }) {
  const { page } = trip;
  return (
    <DestinationScreen
      caption={phoneCaption(trip, note.changed)}
      note={note.text.trim()}
      page={page?.published ?? null}
      photo={page?.photo?.path ?? null}
    />
  );
}

/** What staff must know before the choice below: it may be old, or travellers may not have it yet. */
function Notices({ refused, trip }: { refused: boolean; trip: TripPage }) {
  return (
    <>
      {refused ? (
        <PartNotice title="This part could not be read again" urgent>
          What you see may be old. A note you typed is still here.
        </PartNotice>
      ) : null}
      {trip.page && !trip.page.published ? (
        <PartNotice title={`${titleOf(trip, trip.chosenId)} is not published`}>
          Travellers read nothing about the place until it is. Open the page to publish it.
        </PartNotice>
      ) : null}
    </>
  );
}

function LoadedPart({
  destination,
  refused,
  trip,
}: {
  destination: string;
  refused: boolean;
  trip: TripPage;
}) {
  const router = useRouter();
  const { jobCardId } = usePartPlace();
  const note = useTripNote(jobCardId, trip);
  const { choose, ...choosing } = useChoose(jobCardId, trip);
  const [open, setOpen] = useState(false);
  const { choices, chosenId, suggestedId } = trip;
  const { content, land, landing, stay } = useLanding(chosenId);
  const ask = () => {
    stay();
    setOpen(true);
  };
  const suggested = titleOf(trip, suggestedId);
  let main: RecordAction | null = null;
  let second: RecordAction | null = null;
  if (chosenId) {
    const href = guideHref(chosenId);
    second = {
      id: "open",
      label: "Open the page",
      onSelect: () => leavePageFor(href, () => router.push(href)),
    };
  } else if (suggestedId) {
    main = {
      id: "accept",
      label: `Use ${suggested}`,
      onSelect: async () => {
        await land(choose(suggestedId));
      },
      pendingLabel: "Choosing…",
    };
    second = { id: "choose", label: "Choose another page", onSelect: ask };
  } else if (choices.length > 0) {
    main = { id: "choose", label: "Choose a page", onSelect: ask };
  }
  return (
    <PartFrame
      help={HELP}
      main={main}
      phone={<TripPhone note={note} trip={trip} />}
      second={second}
    >
      <div className="space-y-4" ref={content}>
        <Notices refused={refused} trip={trip} />
        {chosenId ? (
          <ChosenPage destination={destination} onChange={ask} trip={trip} />
        ) : (
          <NoPage destination={destination} problem={open ? null : choosing.problem} trip={trip} />
        )}
      </div>
      {chosenId || trip.note || note.changed ? (
        <TripNoteForm
          help={chosenId ? "" : "Travellers read it once a page is chosen"}
          note={note}
          theirs={trip.note}
        />
      ) : null}
      <SacredPlaces jobCardId={jobCardId} />
      <p className="sr-only" role="status">
        {chosenId ? `${titleOf(trip, chosenId)} is chosen for this trip.` : ""}
      </p>
      <ChooseDialog
        choosing={{ ...choosing, choose: (guideId) => land(choose(guideId)) }}
        destination={destination}
        landing={landing}
        onClose={() => setOpen(false)}
        open={open}
        trip={trip}
      />
    </PartFrame>
  );
}

/** The page this trip's travellers read about where they are going, and a note for them alone. */
export default function DestinationPart() {
  const { jobCardId } = usePartPlace();
  const { refused, trip } = useTripPage(jobCardId);
  // The Job Card around this part already reads the trip, so asking again costs nothing.
  const card = useQuery(api.crm.jobCards.getCommandCenter, { jobCardId });
  if (!(trip && card)) {
    return (
      <PartFrame help={HELP}>
        <PartWaiting />
      </PartFrame>
    );
  }
  return (
    <LoadedPart
      destination={card.jobCard.destination?.trim() ?? ""}
      refused={refused}
      trip={trip}
    />
  );
}
