import { ConvexError } from "convex/values";
import { errorWords } from "@/lib/portal/errorWords";
import { ChangedMeanwhileError } from "@/lib/portal/recordChanges";

export function travelError(cause: unknown, fallback: string) {
  if (cause instanceof ChangedMeanwhileError) {
    return cause.message;
  }
  return (cause instanceof ConvexError && errorWords(cause)) || fallback;
}
