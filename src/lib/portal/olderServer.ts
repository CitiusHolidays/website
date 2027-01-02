import { api } from "@convex/_generated/api";
import type { ConvexReactClient, MutationOptions } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError, type Value } from "convex/values";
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

/** The words that a clash check has for a field it does not know (`assertStillAsSeen`). */
const isUnknownField = (name: string, error: ConvexError<Value>) =>
  (ADDED_SEEN.get(name) ?? []).some((field) =>
    JSON.stringify(error.data).includes(`This form cannot check ${field}.`)
  );

const NO_SUCH_FUNCTION = "Could not find public function";

/** Whether the question for `comparesSaves` fails, and how: in production both read "Server Error". */
async function askForMark(client: Client) {
  try {
    await client.query(api.crm.staff.comparesSaves, {});
    return "there";
  } catch (error) {
    // Our own refusal comes from the function itself.
    if (error instanceof ConvexError) {
      return "there";
    }
    return error instanceof Error && error.message.includes(NO_SUCH_FUNCTION) ? "gone" : "unclear";
  }
}

/** A question that both releases have, about a row that is nowhere, so no answer to it is a kept one. */
async function answersNow(client: Client) {
  try {
    await client.query(api.crm.ops.getTourManagerListRow, { tourManagerId: crypto.randomUUID() });
    return true;
  } catch (error) {
    return error instanceof ConvexError;
  }
}

/**
 * Whether this is a server of the release before. Anything short of that is taken for our own: a fault
 * that passes must not send a save without what its person saw, for it would write over a colleague.
 */
async function isOlderServer(client: Client) {
  const first = await askForMark(client);
  if (first !== "unclear") {
    return first === "gone";
  }
  return (await answersNow(client)) && (await askForMark(client)) !== "there";
}

/** The older server takes these in a second call, as its own page sends them. */
async function finishHotel(
  mutation: Save,
  hotelId: string,
  { earlyCheckIn = false, lateCheckout = false }: Args
) {
  try {
    await mutation(api.crm.ops.updateHotel, { earlyCheckIn, hotelId, lateCheckout });
  } catch (refusal) {
    // The person hears that nothing was saved and saves again, so this one must not stay.
    await mutation(api.crm.ops.removeHotel, { hotelId });
    throw refusal;
  }
}

/** Every save of this client is sent again without what an older server refused it for. */
export function speaksToOlderServers<Any extends Client>(client: Any): Any {
  // SAFETY: the client takes any function with the arguments of that function, as its callers give them.
  const action = client.action.bind(client) as Save;
  // SAFETY: as above.
  const mutation = client.mutation.bind(client) as Save;
  const careful =
    (send: Save): Save =>
    async (reference, sent, options) => {
      try {
        return await send(reference, sent, options);
      } catch (error) {
        const args = sent ?? {};
        const name = getFunctionName(reference);
        const before = asBefore(name, args);
        if (
          (error instanceof ConvexError && !isUnknownField(name, error)) ||
          !(ADDED_ARGUMENTS.has(name) || ADDED_SEEN.has(name)) ||
          JSON.stringify(before) === JSON.stringify(args) ||
          !(await isOlderServer(client))
        ) {
          throw error;
        }
        // A server refuses a call for its arguments before it runs any of it, so nothing is done twice.
        const answer = await send(reference, before, options);
        if (name === NEW_HOTEL && (args.earlyCheckIn || args.lateCheckout)) {
          // SAFETY: what `createHotel` answers.
          await finishHotel(mutation, (answer as { id: string }).id, args);
        }
        return answer;
      }
    };
  return Object.assign(client, { action: careful(action), mutation: careful(mutation) });
}
