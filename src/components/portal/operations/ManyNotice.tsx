"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { countWords, plural } from "@/lib/portal/tripNeeds";
import { inTurn, partsInTurn } from "./inTurn";
import {
  forgetManyChange,
  forgetPeople,
  givenBy,
  type ManyChange,
  putBackOf,
  useManyChanges,
  whoHasIt,
  whoIsLikeIt,
} from "./manyChange";
import { useOperations } from "./operationsContext";
import { Problem, Progress, useSave } from "./panels/panelParts";
import { useAskMany } from "./useAskMany";
import { useStaffId } from "./useStaffId";
import type { Person } from "./useTrip";

/** As many as the server puts back in one call. */
const AT_ONCE = 25;

function useTakeBack() {
  const putBack = useMutation(api.crm.putBack.putBack);
  const setTravelling = useMutation(api.crm.rooms.setTravelling);
  return async (
    change: ManyChange,
    people: readonly Person[],
    onStep: (done: number, total: number) => void
  ) => {
    // Whoever is back leaves the note at once, also when this stops on the way.
    const isBack = (part: readonly Person[]) =>
      forgetPeople(
        change.id,
        part.map(({ id }) => id)
      );
    if (change.field === "going") {
      const travelling = change.value === "false";
      await inTurn(
        people,
        async (person) => {
          await setTravelling({ travellerId: person.id, travelling });
          isBack([person]);
        },
        onStep
      );
      return;
    }
    let done = 0;
    for (const changedTo of new Set(people.map(({ id }) => givenBy(change, id)))) {
      const some = people.filter(({ id }) => givenBy(change, id) === changedTo);
      const before = done;
      // biome-ignore lint/performance/noAwaitInLoops: One part after the other, as everywhere here.
      await partsInTurn(
        some,
        AT_ONCE,
        async (part) => {
          await putBack({ changedTo, people: part.map((person) => putBackOf(person, change)) });
          isBack(part);
        },
        (step) => onStep(before + step, people.length)
      );
      done += some.length;
    }
  };
}

function numbersOf(change: ManyChange, people: readonly Person[]) {
  const here = people.filter(({ id }) => change.before[id] !== undefined);
  if (change.field === "deleted") {
    const total = Object.keys(change.before).length;
    return { done: total - here.length, has: [], isStopped: here.length > 0, total };
  }
  const has = whoHasIt(here, change);
  const isStopped = !change.isFinished && whoIsLikeIt(here, change).length < here.length;
  return { done: has.length, has, isStopped, total: here.length };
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
  const save = useSave();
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
  const { change, done, has, isStopped, total } = last;
  const isBack = change.field === "going" && change.value === "false";
  const words = plural(done, "person", "people");
  const press = async () => {
    const agreed = await ask(done, {
      confirmLabel: isBack ? "Travelling again" : "Take it back",
      message: isBack
        ? "They count again in every sheet, count and room. Who had a room may get another one."
        : "Each of them gets back what they had before. Who was changed since stays.",
      title: isBack ? `${words} travelling again?` : `Take it back for ${words}?`,
    });
    if (agreed && (await save.run((onStep) => takeBack(change, has, onStep)))) {
      forgetManyChange(change.id);
      toast.success(isBack ? `${words} travelling again.` : `Taken back for ${words}.`);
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
      <Button
        className="ops-link"
        disabled={save.busy}
        onClick={() => forgetManyChange(change.id)}
        type="button"
      >
        Close
      </Button>
      <Progress save={save} />
      <Problem>{save.problem}</Problem>
    </div>
  );
}
