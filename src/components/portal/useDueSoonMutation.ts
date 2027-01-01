import type { FunctionReference, OptionalRestArgs } from "convex/server";
import { dueSoonChanged } from "@/lib/portal/dueSoonReads";
import { useClashMutation } from "./useClashMutation";

/** `useMutation` for a write that can add, change or remove a row of Due soon, which is not live. */
export function useDueSoonMutation<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation
) {
  const save = useClashMutation(mutation);
  return async (...args: OptionalRestArgs<Mutation>) => {
    const result = await save(...args);
    dueSoonChanged();
    return result;
  };
}
