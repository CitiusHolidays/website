import { createContext, use } from "react";
import type { Departure, TripReader } from "@/lib/portal/tripNeeds";
import type { TripToDo } from "@/lib/portal/tripToDo";
import type { Thing } from "./operationsAddress";
import type { TripDrops } from "./useTripDrops";

export interface OperationsState {
  /** Back by one panel. */
  back: () => void;
  /** Shows one trip on To do, or the list of them again on a phone. */
  chooseTrip: (key: string | null) => void;
  /** Closes every panel. */
  close: () => void;
  /** Google Drive is not connected: said on every page to who adds passports, or an empty text. */
  driveOff: string;
  drops: TripDrops;
  /** This thing is finished: says so, and goes on to the next one. */
  finish: (
    options?: {
      message?: string;
      next?: string;
      undo?: () => Promise<object | null>;
      /** What opens once it is undone. */
      undoneTo?: string;
    },
    /** Says what was saved, and moves nothing. */ left?: boolean
  ) => void;
  /** Whether the panel that asks was left, as it can be while it saves. The same one may be open again. */
  isLeft: () => boolean;
  mine: boolean;
  more: boolean;
  open: (key: string) => void;
  /** Why no passports can be dropped, for where somebody tries to, or an empty text. */
  passportsOff: string;
  reader: TripReader;
  search: string;
  setMine: (mine: boolean) => void;
  setSearch: (search: string) => void;
  /** The trips the search and "My trips" leave. */
  shown: readonly Departure[];
  thing: Thing | null;
  /** What there is to do on the trips on show, in the order of the To do page. */
  toDo: readonly TripToDo[];
  /** The office date in India, YYYY-MM-DD. */
  today: string;
  /** Every trip this person may see, whatever is searched for. Undefined while they load. */
  trips: readonly Departure[] | undefined;
}

export const OperationsContext = createContext<OperationsState | null>(null);

export function useOperations() {
  const state = use(OperationsContext);
  if (!state) {
    throw new Error("The Operations pages need their provider");
  }
  return state;
}
