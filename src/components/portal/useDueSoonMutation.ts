import { useMutation } from "convex/react";
import type { FunctionReference, FunctionReturnType, OptionalRestArgs } from "convex/server";
import { dueSoonChanged } from "@/lib/portal/dueSoonReads";

/** `useMutation` for a write that can add, change or remove a row of Due soon, which is not live. */
export function useDueSoonMutation<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation
) {
  const save = useMutation(mutation);
  return async (...args: OptionalRestArgs<Mutation>): Promise<FunctionReturnType<Mutation>> => {
    const result = await save(...args);
    dueSoonChanged();
    return result;
  };
}
