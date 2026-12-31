import { useSession } from "@/lib/auth-client";

const UNAUTHORIZED = 401;

/** Who is signed in. A check that failed does not say that nobody is. */
export function useSessionCheck() {
  const { data, error, isPending, refetch } = useSession();
  const userId = data?.user?.id;
  const hasFailed = !(userId || isPending) && error !== null && error.status !== UNAUTHORIZED;
  return { hasFailed, isPending, refetch, userId };
}
