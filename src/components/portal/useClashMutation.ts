import { useMutation } from "convex/react";
import type { FunctionReference, FunctionReturnType, OptionalRestArgs } from "convex/server";
import { type ClashAnswer, clashOf } from "@/lib/portal/recordChanges";

/**
 * `useMutation` for a command that compares what its person saw (`seen`). The server answers a clash
 * instead of throwing it, because a thrown error is logged with the values in it. Here that answer
 * becomes a `ChangedMeanwhileError` again, so no caller can take a refusal for a save.
 */
export function useClashMutation<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation
) {
  const save = useMutation(mutation);
  return async (
    ...[args]: OptionalRestArgs<Mutation>
  ): Promise<Exclude<FunctionReturnType<Mutation>, ClashAnswer>> => {
    // SAFETY: only commands with `seenArgs` take `seen`, and those take `answersClash` beside it.
    const sent = (args && "seen" in args ? { ...args, answersClash: true } : args) as typeof args;
    // SAFETY: the same arguments as `save` takes, as one tuple.
    const result = await save(...([sent] as OptionalRestArgs<Mutation>));
    const clash = clashOf(result);
    if (clash) {
      throw clash;
    }
    return result;
  };
}
