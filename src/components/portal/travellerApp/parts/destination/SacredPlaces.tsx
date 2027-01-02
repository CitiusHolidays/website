// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { Checkbox } from "@/components/ui/application-checkbox";
import { SITES } from "@/data/sacredBharat/sites";
import { mapMutationError } from "@/lib/portal/runMutation";
import { getSite } from "@/lib/sacredBharat/catalogue";
import { OFFLINE_MESSAGE, useOffline } from "../../useOffline";
import { PlanDialog } from "../day-plan/PlanDialog";

/** Places the list starts with. The search finds the rest. */
const SHOWN = 30;

const BETWEEN_WORDS = /\s+/;

const nameOf = (id: string) => getSite(id)?.name ?? id;

/** The places that hold every word of the search in their name, town or state. */
function placesFor(search: string, picked: readonly string[]) {
  const words = search.toLowerCase().split(BETWEEN_WORDS).filter(Boolean);
  const found = SITES.filter(({ name, place, state }) => {
    const text = `${name} ${place} ${state}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const pickedIds = new Set(picked);
  const isPicked = ({ id }: (typeof SITES)[number]) => pickedIds.has(id);
  return [...found.filter(isPicked), ...found.filter((site) => !isPicked(site))];
}

function PlacesDialog({
  jobCardId,
  onClose,
  saved,
}: {
  jobCardId: string;
  onClose: () => void;
  saved: readonly string[];
}) {
  const setForTrip = useMutation(api.crm.tripSacredPlaces.setForTrip);
  const offline = useOffline();
  const running = useRef(false);
  /** The list as it was when this opened. A change from somebody else is then refused, not lost. */
  const [seen] = useState(saved);
  const [picked, setPicked] = useState(saved);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const found = placesFor(search, seen);
  const [pickedIds, seenIds] = [new Set(picked), new Set(seen)];
  const isUnchanged = picked.length === seen.length && picked.every((id) => seenIds.has(id));

  const save = async () => {
    if (running.current) {
      return;
    }
    if (offline) {
      setProblem(OFFLINE_MESSAGE);
      return;
    }
    running.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await setForTrip({ jobCardId, seen: [...seen], siteIds: [...picked] });
      onClose();
    } catch (cause) {
      setProblem(mapMutationError(cause, "The places were not saved. Try again."));
    }
    running.current = false;
    setBusy(false);
  };

  return (
    <PlanDialog
      busy={busy}
      closeLabel="Cancel"
      error={problem}
      help="After the trip these lamps are lit for every traveller who joined it in the app."
      onClose={onClose}
      onSubmit={save}
      open
      submitDisabled={isUnchanged}
      submitLabel="Save the places"
      title="Sacred places on this trip"
      unsaved={!isUnchanged}
    >
      <PortalSearchField
        label="Search by place or state"
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          // Enter here finds; it does not save.
          if (event.key === "Enter") {
            event.preventDefault();
          }
        }}
        placeholder="Search by place or state"
        value={search}
        wrapperClassName="mb-3"
      />
      <ul className="-my-1 divide-y divide-brand-border">
        {found.slice(0, SHOWN).map(({ id, name, place, state }) => (
          <li key={id}>
            <Checkbox
              checked={pickedIds.has(id)}
              className="flex min-h-14 cursor-pointer items-center gap-3 py-2.5 text-sm"
              onCheckedChange={(isOn) => {
                setProblem(null);
                setPicked((ids) => (isOn ? [...ids, id] : ids.filter((other) => other !== id)));
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="wrap-anywhere block font-medium text-brand-dark">{name}</span>
                <span className="block text-[length:var(--portal-meta-size)] text-brand-muted">
                  {place}, {state}
                </span>
              </span>
            </Checkbox>
          </li>
        ))}
      </ul>
      <p className="py-3 text-brand-muted text-sm" role="status">
        {found.length === 0 ? "No place is found." : null}
        {found.length > SHOWN ? `${found.length - SHOWN} more. Search to find them.` : null}
      </p>
    </PlanDialog>
  );
}

function wordsFor(siteIds: readonly string[], hasEndDate: boolean) {
  if (siteIds.length === 0) {
    return "None chosen. Choose the temples this trip visits. They light up in its travellers' Sacred Bharat passport after it ends.";
  }
  return hasEndDate
    ? "The day after the trip ends, these places light up in the Sacred Bharat passport of every traveller who joined this trip with their invite."
    : "This trip has no end date yet, so nothing is lit until it has one.";
}

/** Which places of the sacred places passport this trip visits. */
export function SacredPlaces({ jobCardId }: { jobCardId: string }) {
  const trip = useQuery(api.crm.tripSacredPlaces.forTrip, { jobCardId });
  const [open, setOpen] = useState(false);
  if (!trip) {
    return null;
  }
  const { hasEndDate, siteIds } = trip;
  return (
    <section
      aria-label="Sacred places"
      className="mt-6 flex flex-wrap items-start gap-x-4 gap-y-2 border-brand-border border-t pt-4"
    >
      <div className="min-w-0 flex-1 basis-40 text-sm">
        <h3 className="font-medium text-brand-dark">Sacred places</h3>
        {siteIds.length > 0 ? (
          <p className="wrap-anywhere mt-0.5 text-brand-dark">{siteIds.map(nameOf).join(", ")}</p>
        ) : null}
        <p className="mt-0.5 max-w-prose text-pretty text-[length:var(--portal-meta-size)] text-brand-muted">
          {wordsFor(siteIds, hasEndDate)}
        </p>
      </div>
      <button
        aria-label={siteIds.length > 0 ? "Change the sacred places" : "Choose the sacred places"}
        className="portal-quiet-btn -mr-2.5"
        onClick={() => setOpen(true)}
        type="button"
      >
        {siteIds.length > 0 ? "Change" : "Choose"}
      </button>
      {open ? (
        <PlacesDialog jobCardId={jobCardId} onClose={() => setOpen(false)} saved={siteIds} />
      ) : null}
    </section>
  );
}
