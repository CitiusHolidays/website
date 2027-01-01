import { ConvexError } from "convex/values";
import { errorWords } from "@/lib/portal/errorWords";

/**
 * The server's refusal names every kind of open work. The dialog lists the same work with links, so
 * there its first line is enough.
 */
export async function refusedInOneLine<Result>(deletion: Promise<Result>) {
  try {
    return await deletion;
  } catch (cause) {
    const [firstLine] = errorWords(cause)?.split("\n") ?? [];
    throw firstLine ? new ConvexError(firstLine) : cause;
  }
}
