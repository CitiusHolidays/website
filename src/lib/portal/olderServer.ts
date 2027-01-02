import { api } from "@convex/_generated/api";
import type { ConvexReactClient, MutationOptions } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { ADDED_ARGUMENTS } from "./addedArguments";

type Args = Record<string, Value>;
type Save = (
  reference: FunctionReference<"action" | "mutation">,
  args?: Args,
  options?: MutationOptions<Args>
) => Promise<Value>;
type Client = Pick<ConvexReactClient, "action" | "mutation" | "query">;
const NEW_HOTEL = getFunctionName(api.crm.ops.createHotel);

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
      const added = new Set(ADDED_ARGUMENTS.get(name));
      if (!Object.keys(args).some((each) => added.has(each)) || (await comparesSaves(client))) {
        return await send(reference, args, options);
      }
      const known = Object.entries(args).filter(([each]) => !added.has(each));
      const answer = await send(reference, Object.fromEntries(known), options);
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
