"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { OFFLINE_MESSAGE, useOffline } from "../../useOffline";
import { counted, refusedWords } from "./checklistWords";
import { inSentence, type State, type TravellerId, type TravellerRow } from "./gridData";
import type { Item } from "./itemEdits";

const SET_TO = { done: "done", not_needed: "not needed", todo: "to do" } as const;

const markKey = (travellerId: string, itemId: string) => `${travellerId} ${itemId}`;

function manyWords(item: Item, state: State, asked: number, changed: number) {
  const already = asked - changed;
  const people = counted(asked, "traveller");
  const words = `${item.title} is ${SET_TO[state]} for ${people}`;
  return already > 0 ? `${words}. ${already === asked ? "All" : already} were already.` : words;
}

/**
 * Setting items for travellers. What was chosen shows at once and is dimmed until the server has it;
 * refused, the cell goes back to what it was and the reason is said.
 */
export function useMarks(jobCardId: string) {
  const setState = useMutation(api.crm.travellerChecklists.setState);
  const toast = usePortalToast();
  const offline = useOffline();
  const [saving, setSaving] = useState<ReadonlyMap<string, State>>(new Map());
  const [markingMany, setMarkingMany] = useState(false);
  const running = useRef(false);

  const send = async (item: Item, state: State, travellerIds: TravellerId[]) => {
    if (offline) {
      toast.error(OFFLINE_MESSAGE);
      return null;
    }
    const keys = travellerIds.map((id) => markKey(id, item.id));
    setSaving((now) => new Map([...now, ...keys.map((key) => [key, state] as const)]));
    const answer = await setState({ itemId: item.id, jobCardId, state, travellerIds }).catch(
      (cause: unknown) => {
        toast.error(refusedWords(cause));
        return null;
      }
    );
    const done = new Set(keys);
    setSaving((now) => new Map([...now].filter(([key]) => !done.has(key))));
    return answer;
  };

  return {
    /** Sets one item for one traveller. */
    mark: async (item: Item, state: State, travellerId: TravellerId) => {
      if (!saving.has(markKey(travellerId, item.id))) {
        await send(item, state, [travellerId]);
      }
    },
    markingMany,
    /** Sets one item for everyone chosen, all of them or nobody. True when the server did it. */
    markMany: async (item: Item, state: State, travellerIds: TravellerId[]) => {
      if (running.current) {
        return false;
      }
      running.current = true;
      setMarkingMany(true);
      const answer = await send(item, state, travellerIds);
      running.current = false;
      setMarkingMany(false);
      if (answer) {
        toast.success(manyWords(item, state, travellerIds.length, answer.changed));
      }
      return answer !== null;
    },
    /** The traveller's state on an item, with what is on its way. */
    stateOf: (row: TravellerRow, itemId: string) => {
      const own = row.states.find((state) => state.itemId === itemId);
      const next = saving.get(markKey(row.travellerId, itemId));
      return own && { ...own, saving: next !== undefined, state: next ?? own.state };
    },
  };
}

export type Marks = ReturnType<typeof useMarks>;

/** For a screen reader and for the menu's head: which item of which traveller. */
export const cellName = (item: Item, fullName: string) => `${inSentence(item.title)}, ${fullName}`;
