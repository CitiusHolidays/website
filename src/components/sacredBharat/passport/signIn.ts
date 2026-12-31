import { signInHrefWithReturn } from "@/lib/auth-return-path";
import { getAuthVariant } from "@/lib/auth-sign-in-targets";
import { LEADERBOARD, PASSPORT } from "./GameParts";

const guest = getAuthVariant("guest");

/** Sign-in that comes back to the game, where the passport of this device joins the account. */
export const SIGN_IN_AND_KEEP = signInHrefWithReturn(PASSPORT, guest);
export const SIGN_IN_AND_JOIN = signInHrefWithReturn(LEADERBOARD, guest);
