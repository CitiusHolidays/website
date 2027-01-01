import type { SeenValues } from "@convex/crm/seenValues";
import { useRef } from "react";
import { ChangedMeanwhileError } from "@/lib/portal/recordChanges";

/**
 * A save that names in `seen` what its person changed from, made with `useClashMutation`. The server
 * refuses it when somebody else saved another value meanwhile, and says which. The person has read that value then, so their next
 * save of the same record is compared with it: saving again keeps theirs. A value that was changed
 * once more since is told again.
 */
export function useSaveAgain<Args extends { seen?: SeenValues }, Result>(
  save: (args: Args) => Promise<Result>,
  recordOf: (args: Args) => string
) {
  const toldRef = useRef(new Map<string, SeenValues>());
  return async (args: Args): Promise<Result> => {
    const record = recordOf(args);
    const told = Object.entries(toldRef.current.get(record) ?? {}).filter(
      ([field]) => args.seen && field in args.seen
    );
    try {
      const result = await save(
        told.length > 0 ? { ...args, seen: { ...args.seen, ...Object.fromEntries(told) } } : args
      );
      toldRef.current.delete(record);
      return result;
    } catch (error) {
      if (error instanceof ChangedMeanwhileError) {
        // SAFETY: `now` holds what the server compares `seen` with, so the same kinds of value.
        const now = error.now as SeenValues;
        toldRef.current.set(record, { ...toldRef.current.get(record), ...now });
      }
      throw error;
    }
  };
}
