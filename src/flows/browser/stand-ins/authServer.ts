import type { FunctionReference } from "convex/server";
import type { Value } from "convex/values";
import { redirect } from "next/navigation";
import { frontTab } from "../app";
import { ORIGIN } from "../tab";

/**
 * In place of `@/lib/auth-server` in a flow: the person is signed in already, so the token is only a
 * sign that there is one. Real sign-in stays with the Playwright specs.
 */
const TOKEN = "flow";
type Args = Record<string, Value>;

const person = () => {
  const { person: signedIn } = frontTab();
  if (!signedIn) {
    throw new Error("Nobody is signed in");
  }
  return signedIn;
};

export const AUTH_TOKEN_EXCHANGE_KINDS = Object.freeze({
  CONFIGURATION: "configuration",
  MALFORMED: "malformed",
  TRANSIENT: "transient",
});
export class AuthTokenExchangeError extends Error {}
export const isRetryableAuthTokenExchangeError = () => false;
export const resolveTrustedAppOrigin = () => ORIGIN;
export const getToken = () => Promise.resolve(TOKEN);
export const fetchConvexTokenFromHeaders = getToken;
export const fetchAuthQuery = (reference: FunctionReference<"query">, args: Args = {}) =>
  person().backend.client.query(reference, args);
export const fetchAuthMutation = (reference: FunctionReference<"mutation">, args: Args = {}) =>
  person().backend.client.mutation(reference, args);
export const fetchAuthAction = (reference: FunctionReference<"action">, args: Args = {}) =>
  person().backend.client.action(reference, args);

export function getServerUser() {
  const { role } = person();
  return Promise.resolve({
    email: `e2e-${role}@citius-e2e.test`,
    image: null,
    name: `E2E ${role}`,
  });
}
export async function requireAuth() {
  const user = await getServerUser();
  if (!user) {
    redirect("/auth/connect");
  }
  return { session: { user }, user };
}
