import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import AuthShell from "@/components/auth/AuthShell";
import { authErrorCopy, authErrorRetryHref } from "@/lib/auth-error-copy";

export const metadata = {
  description: "Sign-in could not be completed.",
  robots: { follow: false, index: false },
  title: "Sign-in problem",
};

const PRIMARY_ACTION_CLASS =
  "group flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1026] px-4 py-3 font-medium text-lg text-white transition-[background-color,transform] duration-150 hover:bg-[#1a2c4e] focus-visible:outline focus-visible:outline-2 focus-visible:outline-auth-accent-ink focus-visible:outline-offset-2 active:scale-[0.99]";

const SECONDARY_ACTION_CLASS =
  "flex min-h-12 w-full items-center justify-center rounded-lg border border-[#0B1026]/15 px-4 py-3 font-medium text-[#0B1026] transition-colors duration-150 hover:bg-[#0B1026]/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-auth-accent-ink focus-visible:outline-offset-2";

// Google sign-in sends failures here as `?error=<code>&from=<area>` (see `signInWithGoogle`), and
// Better Auth's own error endpoint forwards here too (`onAPIError.errorURL`).
async function AuthErrorRoute({ searchParams }) {
  const params = (await searchParams) ?? {};
  const pick = (value) => (Array.isArray(value) ? value[0] : value);
  const copy = authErrorCopy(pick(params.error));
  const retryHref = authErrorRetryHref(pick(params.from));

  return (
    <AuthShell description={copy.body} title={copy.title}>
      <div className="space-y-3">
        <Link className={PRIMARY_ACTION_CLASS} href={retryHref}>
          <span>Back to sign in</span>
          <ArrowRight
            aria-hidden="true"
            className="size-5 transition-transform fine-hover:group-hover:translate-x-1"
          />
        </Link>
        <Link className={SECONDARY_ACTION_CLASS} href="/contact">
          Contact us
        </Link>
        {copy.code ? (
          <p className="pt-2 text-center text-[#0B1026]/55 text-sm">
            Error code: <span className="font-medium text-[#0B1026]/75">{copy.code}</span>
          </p>
        ) : null}
      </div>
    </AuthShell>
  );
}

export default function AuthErrorPage({ searchParams }) {
  return (
    <Suspense fallback={<AuthShell title="Signing you in" />}>
      <AuthErrorRoute searchParams={searchParams} />
    </Suspense>
  );
}
