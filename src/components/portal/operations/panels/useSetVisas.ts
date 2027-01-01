import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { propertiesWhen } from "@/lib/runtimeValues";
import { type OnStep, partsInTurn } from "../inTurn";
import type { OnReached } from "../manyChange";
import type { Person } from "../useTrip";

const AT_ONCE = 50;

interface VisaAnswer {
  status: string;
  travellerId: string;
}

/**
 * The status a screen shows for each of these people, which the server compares before it writes. Rows
 * without a version come from a server that cannot compare yet, and then nothing is sent.
 */
export const visasSeen = (people: readonly Person[]): ReadonlyMap<string, string> =>
  new Map(
    people
      .filter(({ version }) => version)
      .map((person) => [
        person.id,
        person.notRecordedFields.includes("visaRequired") ? "" : person.visaStatus,
      ])
  );

/**
 * One status for many people, a part at a time, since the server takes fifty. Answers with those it
 * left alone, because somebody else gave them another status since `seen`.
 */
export function useSetVisas() {
  const setMany = useMutation(api.crm.visa.setMany);
  return async (
    travellerIds: readonly string[],
    status: Parameters<typeof setMany>[0]["status"],
    {
      onReached,
      onStep,
      press,
      seen = new Map(),
    }: {
      onReached?: OnReached;
      onStep?: OnStep;
      press?: string;
      seen?: ReadonlyMap<string, string>;
    } = {}
  ) => {
    const left: VisaAnswer[] = [];
    await partsInTurn(
      travellerIds,
      AT_ONCE,
      async (part) => {
        const seenStatuses = Object.fromEntries(
          part.flatMap((id) => {
            const shown = seen.get(id);
            return shown === undefined ? [] : [[id, shown]];
          })
        );
        const answer = await setMany({
          ...propertiesWhen(seen.size > 0, () => ({ seenStatuses })),
          press,
          status,
          travellerIds: part,
        });
        onReached?.(answer.changedIds);
        left.push(...(answer.left ?? []));
      },
      onStep
    );
    return left;
  };
}
