import { api } from "@convex/_generated/api";
import type { ConvexReactClient, MutationOptions } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { isRuntimeObject } from "@/lib/runtimeValues";
import { ADDED_ARGUMENTS, ADDED_SEEN } from "./addedArguments";

type Args = Record<string, Value>;
type Save = (
  reference: FunctionReference<"action" | "mutation">,
  args?: Args,
  options?: MutationOptions<Args>
) => Promise<Value>;
type Client = Pick<ConvexReactClient, "action" | "mutation" | "query">;
const NEW_HOTEL = getFunctionName(api.crm.ops.createHotel);

function without(values: Args, names: readonly string[] = []) {
  const left = new Set(names);
  return Object.fromEntries(Object.entries(values).filter(([name]) => !left.has(name)));
}

/** What the release before this one takes of it. */
function asBefore(name: string, args: Args) {
  const known = without(args, ADDED_ARGUMENTS.get(name));
  const { seen } = known;
  return isRuntimeObject(seen) && ADDED_SEEN.has(name)
    ? // SAFETY: `seen` holds fields by their names in every command that takes it.
      { ...known, seen: without(seen as Args, ADDED_SEEN.get(name)) }
    : known;
}

/** Asked anew each time: an older server can be put back while the page is open. */
async function comparesSaves(client: Client) {
  try {
    return await client.query(api.crm.staff.comparesSaves, {});
  } catch {
    return false;
  }
}

/** Every save of this client leaves out what an older server would refuse it for. */
export function speaksToOlderServers<Any extends Client>(client: Any): Any {
  // SAFETY: the client takes any function with the arguments of that function, as its callers give them.
  const action = client.action.bind(client) as Save;
  // SAFETY: as above.
  const mutation = client.mutation.bind(client) as Save;
  const careful =
    (send: Save): Save =>
    async (reference, sent, options) => {
      const args = sent ?? {};
      const name = getFunctionName(reference);
      if (!(ADDED_ARGUMENTS.has(name) || ADDED_SEEN.has(name))) {
        return await send(reference, sent, options);
      }
      const before = asBefore(name, args);
      if (JSON.stringify(before) === JSON.stringify(args) || (await comparesSaves(client))) {
        return await send(reference, args, options);
      }
      const answer = await send(reference, before, options);
      const { earlyCheckIn = false, lateCheckout = false } = args;
      if (name === NEW_HOTEL && (earlyCheckIn || lateCheckout)) {
        // The older server takes these in a second call, as its own page sends them.
        // SAFETY: what `createHotel` answers.
        const { id } = answer as { id: string };
        await mutation(api.crm.ops.updateHotel, { earlyCheckIn, hotelId: id, lateCheckout });
      }
      return answer;
    };
  return Object.assign(client, { action: careful(action), mutation: careful(mutation) });
}
