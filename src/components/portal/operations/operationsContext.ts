import { createContext, use } from "react";
import type { Departure, TripItem, TripReader } from "@/lib/portal/tripNeeds";
import type { Thing } from "./operationsAddress";
import type { TripDrops } from "./useTripDrops";

export interface OperationsState {
  /** Back by one panel. */
  back: () => void;
  /** Closes every panel. */
  close: () => void;
  drops: TripDrops;
  /** This thing is finished: says so, and goes on to the next one. */
  finish: (options?: {
    message?: string;
    next?: string;
    undo?: () => Promise<object | null>;
    /** What opens once it is undone. */
    undoneTo?: string;
  }) => void;
  /** Everything that is not done, of the trips on show. */
  items: readonly TripItem[];
  mine: boolean;
  more: boolean;
  open: (key: string) => void;
  /** Why no passports can be added, or an empty text. */
  passportsOff: string;
  reader: TripReader;
  search: string;
  setMine: (mine: boolean) => void;
  setSearch: (search: string) => void;
  /** The trips the search and "My trips" leave. */
  shown: readonly Departure[];
  thing: Thing | null;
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
