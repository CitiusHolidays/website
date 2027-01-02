"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { countWords, personName, plural } from "@/lib/portal/tripNeeds";
import { inTurn, partsInTurn } from "./inTurn";
import { forgetPeople, type ManyChange, useManyChanges, whoHasIt, whoIsLikeIt } from "./manyChange";
import { useOperations } from "./operationsContext";
import { Problem, Progress, useSave } from "./panels/panelParts";
import { useAskMany } from "./useAskMany";
import { useStaffId } from "./useStaffId";
import type { Person } from "./useTrip";

/** As many as the server puts back in one call. */
const AT_ONCE = 25;

/** Takes a press back for these people, and answers who is as before it. The others were changed since. */
function useTakeBack() {
  const putBack = useMutation(api.crm.putBack.putBack);
  const setTravelling = useMutation(api.crm.rooms.setTravelling);
  return async (
    { field, id: press, value }: ManyChange,
    people: readonly Person[],
    onStep: (done: number, total: number) => void
  ) => {
    const back = new Set<string>();
    // Whoever is settled leaves the note at once, also when this stops on the way.
    const settle = (part: readonly string[], changed: readonly string[]) => {
      for (const id of changed) {
        back.add(id);
      }
      forgetPeople(press, part);
    };
    const ids = people.map(({ id }) => id);
    if (field === "going") {
      await inTurn(
        ids,
        async (travellerId) => {
          const travelling = value === "false";
          const { changed } = await setTravelling({ travellerId, travelling, undoes: press });
          settle([travellerId], changed ? [travellerId] : []);
        },
        onStep
      );
    } else if (field !== "deleted") {
      await partsInTurn(
        ids,
        AT_ONCE,
        async (travellerIds) => {
          const { changedIds } = await putBack({ field, press, travellerIds });
          settle(travellerIds, changedIds);
        },
        onStep
      );
    }
    return back;
  };
}

function numbersOf(change: ManyChange, people: readonly Person[]) {
  const ids = new Set(change.people);
  const here = people.filter(({ id }) => ids.has(id));
  if (change.field === "deleted") {
    const total = ids.size;
    return { done: total - here.length, has: [], here, isStopped: here.length > 0, total };
  }
  const has = whoHasIt(here, change);
  const isStopped = !change.isFinished && whoIsLikeIt(here, change).length < here.length;
  return { done: has.length, has, here, isStopped, total: here.length };
}

const NAMED = 3;
/** Whom the way back left as they are, by name. */
function keptWords(kept: readonly Person[]) {
  if (kept.length === 0) {
    return "";
  }
  const names = kept.slice(0, NAMED).map(({ fullName }) => personName(fullName));
  const more = kept.length - names.length;
  const who = `${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return ` ${who} ${kept.length === 1 ? "was changed since then, so the newer value stays" : "were changed since then, so the newer values stay"}.`;
}

/** Somebody can still take it back, or it stopped on the way. */
const isWorthSaying = ({
  change,
  has,
  isStopped,
}: ReturnType<typeof numbersOf> & { change: ManyChange }) =>
  has.length > 0 || (isStopped && !change.isFinished);

/** Nobody can say of the others whether the press reached them: its last part may have been saved. */
function stoppedWords({ field, label }: ManyChange, done: number, total: number) {
  const words = `Stopped on the way. ${label}: ${countWords(done)} of ${plural(total, "person", "people")}`;
  const others = countWords(total - done);
  return field === "deleted"
    ? `${words}, the other ${others} not.`
    : `${words}. Look at the other ${others}.`;
}

/**
 * The last press for many people that somebody here can still take back, or that stopped on the way.
 * The numbers are counted from the people themselves, so nothing is said until all of them are here.
 */
export function ManyNotice({ isWhole, people }: { isWhole: boolean; people: readonly Person[] }) {
  const { reader } = useOperations();
  const changes = useManyChanges(useStaffId());
  const save = useSave("The change for several people");
  const ask = useAskMany();
  const takeBack = useTakeBack();
  const toast = usePortalToast();
  if (!(isWhole && reader.canEdit)) {
    return null;
  }
  const last = changes
    .map((one) => ({ change: one, ...numbersOf(one, people) }))
    .find(isWorthSaying);
  if (!last) {
    return null;
  }
  const { change, done, has, here, isStopped, total } = last;
  const isBack = change.field === "going" && change.value === "false";
  const words = plural(done, "person", "people");
  // Of a press over several trips, the people of the others keep their way back.
  const close = () =>
    forgetPeople(change.id, change.field === "deleted" ? change.people : here.map(({ id }) => id));
  const press = async () => {
    const agreed = await ask(done, {
      confirmLabel: isBack ? "Travelling again" : "Take it back",
      message: isBack
        ? "They count again in every sheet, count and room. Who had a room may get another one."
        : "Each of them gets back what they had before. Anybody changed since then keeps the newer value.",
      title: isBack ? `${words} travelling again?` : `Take it back for ${words}?`,
    });
    let back: ReadonlySet<string> = new Set();
    const isSaved =
      agreed &&
      (await save.run(async (onStep) => {
        back = await takeBack(change, has, onStep);
      }));
    if (isSaved) {
      close();
      const some = plural(back.size, "person", "people");
      const kept = keptWords(has.filter(({ id }) => !back.has(id)));
      toast.success(`${isBack ? `${some} travelling again.` : `Taken back for ${some}.`}${kept}`);
    }
  };
  return (
    <div className="ops-notice" data-quiet="true" role="status">
      <span>{isStopped ? stoppedWords(change, done, total) : `${change.label}: ${words}.`}</span>
      {has.length > 0 ? (
        <Button className="ops-link" disabled={save.busy} onClick={press} type="button">
          {isBack ? "Travelling again" : "Take it back"}
        </Button>
      ) : null}
      <Button className="ops-link" disabled={save.busy} onClick={close} type="button">
        Close
      </Button>
      <Progress save={save} />
      <Problem>{save.problem}</Problem>
    </div>
  );
}
