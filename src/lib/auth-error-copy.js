/**
 * What to tell someone whom Better Auth sent to `/auth/error?error=<code>`. Google's own codes
 * (`access_denied`) and Better Auth's callback codes both arrive here, so each group of codes maps
 * to one plain-language explanation. Unknown codes get the general message.
 */
const RESTART = {
  body: "The sign-in took too long, or it finished in a different tab or browser. Start again from the sign-in page.",
  title: "Your sign-in timed out",
};

const COPY_BY_CODE = {
  access_denied: {
    body: "Google didn't share your account with us, so you're not signed in. Nothing has changed. You can try again, or sign in with your email and password.",
    title: "Google sign-in was cancelled",
  },
  account_already_linked_to_different_user: {
    body: "This Google account is already connected to a different Citius Holidays account. Sign in with that account, or choose another Google account.",
    title: "This Google account is already in use",
  },
  account_not_linked: {
    body: "This email already has a Citius Holidays account with a password. Sign in with your password and confirm your email from the link we send. After that, Google sign-in works for it too.",
    title: "Confirm your email first",
  },
  email_not_found: {
    body: "We need the email address on your Google account to sign you in. Try again and allow access to your email, or sign in with your email and password.",
    title: "Google didn't share your email",
  },
  invalid_callback_request: RESTART,
  invalid_code: RESTART,
  no_code: RESTART,
  please_restart_the_process: RESTART,
  signup_disabled: {
    body: "There's no account for this Google address. Staff and supplier accounts are set up by Citius Holidays, so ask your contact there to invite you.",
    title: "No account for this email",
  },
  state_mismatch: RESTART,
  state_not_found: RESTART,
  state_security_mismatch: RESTART,
  user_not_found: {
    body: "There's no account for this Google address. Check you picked the right Google account, or sign in with your email and password.",
    title: "No account for this email",
  },
};
COPY_BY_CODE.email_not_verified = COPY_BY_CODE.account_not_linked;
COPY_BY_CODE.unable_to_link_account = COPY_BY_CODE.account_not_linked;

const FALLBACK = {
  body: "Something went wrong while signing you in. Please try again. If it keeps happening, contact us and quote the code below.",
  title: "We couldn't sign you in",
};

// Better Auth only forwards codes made of these characters; anything else is not shown back.
const SAFE_CODE = /^[A-Za-z0-9_-]{1,64}$/;

const RETRY_BY_AREA = {
  connect: "/auth/connect",
  guest: "/auth/guest",
  vendor: "/auth/vendor",
};

export function authErrorCopy(rawCode) {
  const code = SAFE_CODE.test(rawCode ?? "") ? rawCode : null;
  const key = code?.toLowerCase();
  const known = key && Object.hasOwn(COPY_BY_CODE, key) ? COPY_BY_CODE[key] : undefined;
  return { ...(known ?? FALLBACK), code };
}

/** The sign-in page to go back to: the one the person started from, or the traveller page. */
export function authErrorRetryHref(area) {
  return Object.hasOwn(RETRY_BY_AREA, area ?? "") ? RETRY_BY_AREA[area] : RETRY_BY_AREA.guest;
}
