// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { guideMatches } from "@convex/lib/destinationGuide";
import { useMutation, useQuery } from "convex/react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import {
  DESTINATION_PAGES,
  foundBy,
  type GuideRow,
  placeNames,
  tripsLabel,
} from "@/components/portal/destinations/destinationWords";
import { GuidePhoto } from "@/components/portal/destinations/GuidePhoto";
import { PageState } from "@/components/portal/destinations/PageState";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { Radio, RadioGroup } from "@/components/ui/application-radio";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PartWaiting } from "../../PartNotice";
import { OFFLINE_MESSAGE, useOffline } from "../../useOffline";
import { PlanDialog } from "../day-plan/PlanDialog";
import { WayLink } from "../hotels-flights/WayLink";
import type { TripPage } from "./useTripPage";

const NONE = "none";
/** From here a list is quicker to search than to read. */
const SEARCHED_FROM = 9;

/** Saves the choice for the trip, keeping the note that is saved, over what this page shows of both. */
export function useChoose(jobCardId: string, { chosenId, note }: TripPage) {
  const setForTrip = useMutation(api.crm.destinationGuides.setForTrip);
  const offline = useOffline();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const choose = async (guideId: string | null) => {
    if (running.current) {
      return false;
    }
    if (offline) {
      setProblem(OFFLINE_MESSAGE);
      return false;
    }
    running.current = true;
    setBusy(true);
    setProblem(null);
    let done = false;
    try {
      await setForTrip({ guideId, jobCardId, note, seen: { guideId: chosenId, note } });
      done = true;
    } catch (cause) {
      setProblem(mapMutationError(cause, "The choice was not saved. Try again."));
    }
    running.current = false;
    setBusy(false);
    return done;
  };
  return { busy, choose, clear: () => setProblem(null), problem };
}

export type Choosing = ReturnType<typeof useChoose>;

function Choice({
  children,
  detail,
  title,
  value,
}: {
  children?: ReactNode;
  detail: string;
  title: string;
  value: string;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the radio inside is the control.
    <label className="flex min-h-14 cursor-pointer items-center gap-3 py-2.5 text-sm has-data-disabled:cursor-not-allowed has-data-disabled:opacity-60">
      <Radio<string> value={value} />
      {children}
      <span className="min-w-0 flex-1">
        <span className="wrap-anywhere block font-medium text-brand-dark">{title}</span>
        <span className="block text-pretty text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {detail}
        </span>
      </span>
    </label>
  );
}

function GuideChoice({ guide, suggested }: { guide: GuideRow; suggested: boolean }) {
  const { draft, id, photo } = guide;
  const places = placeNames(draft.matches);
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <Choice
          detail={[suggested ? "Suggested" : "", places, tripsLabel(guide)]
            .filter(Boolean)
            .join(" · ")}
          title={draft.title}
          value={id}
        >
          <GuidePhoto photo={photo} size="small" />
        </Choice>
      </div>
      <PageState guide={guide} />
    </div>
  );
}

/** Every page of the library, the ones about this trip's destination first. */
export function ChooseDialog({
  choosing,
  destination,
  landing,
  onClose,
  open,
  trip: { chosenId, suggestedId },
}: {
  choosing: Choosing;
  destination: string;
  landing: RefObject<HTMLElement | null>;
  onClose: () => void;
  open: boolean;
  trip: TripPage;
}) {
  const guides = useQuery(api.crm.destinationGuides.list, open ? {} : "skip");
  const [picked, setPicked] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const { busy, choose, clear, problem } = choosing;
  const value = picked ?? chosenId ?? suggestedId ?? "";
  const close = () => {
    setPicked(null);
    setSearch("");
    clear();
    onClose();
  };
  const submit = async () => {
    if (await choose(value === NONE ? null : value)) {
      close();
    }
  };
  const isSuggested = ({ draft }: GuideRow) => guideMatches(draft, destination);
  const found = foundBy(guides ?? [], search);
  const inOrder = [...found.filter(isSuggested), ...found.filter((guide) => !isSuggested(guide))];
  return (
    <PlanDialog
      busy={busy}
      closeLabel="Cancel"
      error={problem}
      finalFocus={landing}
      help={
        <>
          {destination ? `This trip goes to ${destination}. ` : ""}Not in the list?{" "}
          <WayLink href={DESTINATION_PAGES}>Add it under Destination pages</WayLink>
        </>
      }
      onClose={close}
      onSubmit={submit}
      open={open}
      submitDisabled={value === "" || value === chosenId}
      submitLabel={value === NONE ? "Use no page" : "Use this page"}
      title="Choose a destination page"
      unsaved={picked !== null && picked !== chosenId}
    >
      {guides ? (
        <>
          {guides.length >= SEARCHED_FROM ? (
            <PortalSearchField
              label="Search by place"
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                // Enter here finds; it does not choose.
                if (event.key === "Enter") {
                  event.preventDefault();
                }
              }}
              placeholder="Search by place"
              value={search}
              wrapperClassName="mb-3"
            />
          ) : null}
          <RadioGroup<string>
            aria-label="Destination page"
            className="-my-2.5 divide-y divide-brand-border"
            onValueChange={(next) => {
              clear();
              setPicked(next);
            }}
            value={value}
          >
            {inOrder.map((guide) => (
              <GuideChoice guide={guide} key={guide.id} suggested={isSuggested(guide)} />
            ))}
            {chosenId && search === "" ? (
              <Choice
                detail="Travellers read nothing about the place. The note is kept."
                title="No page"
                value={NONE}
              />
            ) : null}
          </RadioGroup>
          {inOrder.length === 0 ? (
            <p className="py-3 text-brand-muted text-sm">No page is found for this place.</p>
          ) : null}
        </>
      ) : (
        <PartWaiting />
      )}
    </PlanDialog>
  );
}
