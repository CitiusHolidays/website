import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { keyedTextHash } from "./passportPayloadCrypto";

/**
 * A STOP that outlives the Traveller who said it (owner, 1 January 2027). The number itself is not
 * kept, only a keyed hash that finds it again when somebody types it. As soon as the number has a
 * contact again the stop moves there, so there is always one of it.
 */

type Ctx = QueryCtx | MutationCtx;

/** Named in the hash, so it never equals the one of a passport number or a birth date. */
const phoneHashOf = (phone: string) => keyedTextHash(`customer-phone-stop:${phone}`);

async function keptStopRow(ctx: Ctx, phone: string): Promise<Doc<"customerPhoneStops"> | null> {
  const phoneHash = await phoneHashOf(phone);
  return await ctx.db
    .query("customerPhoneStops")
    .withIndex("by_phoneHash", (q) => q.eq("phoneHash", phoneHash))
    .unique();
}

const isAnyKept = async (ctx: Ctx) => (await ctx.db.query("customerPhoneStops").first()) !== null;

/** When this number last said STOP, if that is kept. `phone` is "+" and digits. */
export async function keptStopAt(ctx: Ctx, phone: string) {
  return (await isAnyKept(ctx)) ? (await keptStopRow(ctx, phone))?.stoppedAt : undefined;
}

/** Keeps a STOP without its number. The latest one counts. Throws without the server's key. */
export async function keepStop(ctx: MutationCtx, phone: string, stoppedAt: number) {
  const kept = await keptStopRow(ctx, phone);
  if (!kept) {
    await ctx.db.insert("customerPhoneStops", { phoneHash: await phoneHashOf(phone), stoppedAt });
  } else if (kept.stoppedAt < stoppedAt) {
    await ctx.db.patch("customerPhoneStops", kept._id, { stoppedAt });
  }
}

/** Takes the kept STOP out, for the contact that holds it from now on. */
export async function takeKeptStop(ctx: MutationCtx, phone: string) {
  const kept = (await isAnyKept(ctx)) ? await keptStopRow(ctx, phone) : null;
  if (kept) {
    await ctx.db.delete("customerPhoneStops", kept._id);
  }
  return kept?.stoppedAt;
}
