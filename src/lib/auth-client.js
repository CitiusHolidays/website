import { resolveAuthOrigin } from "@convex/lib/authOriginPolicy";
import { convexClient } from "@convex-dev/better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

const baseURL = resolveAuthOrigin({
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  NODE_ENV: process.env.NODE_ENV,
});

export const authClient = createAuthClient({
  baseURL,
  fetchOptions: {
    credentials: "include",
  },
  plugins: [convexClient()],
});

const { signIn, signUp, signOut } = authClient;
export const { useSession } = authClient;

export async function signUpWithEmail({ email, password, name, phoneNumber, callbackURL }) {
  return await signUp.email({
    callbackURL,
    email,
    name,
    password,
    phoneNumber,
  });
}

/**
 * `callbackURL` is only where a verification email leads when the address is not verified yet.
 * Better Auth also navigates there after a successful sign-in, racing the form's own destination,
 * so this answers first and turns that off.
 */
export async function signInWithEmail({ email, password, callbackURL }) {
  return await signIn.email(
    { callbackURL, email, password },
    {
      onSuccess: ({ data }) => {
        data.redirect = false;
      },
    }
  );
}

// `errorCallbackURL` brings a failed or cancelled Google sign-in back to the Citius error page
// instead of Better Auth's built-in one.
export async function signInWithGoogle(callbackURL = "/", errorCallbackURL = "/auth/error") {
  return await signIn.social({
    callbackURL,
    errorCallbackURL,
    provider: "google",
  });
}

export async function logout() {
  return await signOut();
}
