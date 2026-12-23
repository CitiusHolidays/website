import { useEffect } from "react";
import { dueSoonPageShown } from "@/lib/portal/dueSoonReads";

/** For a page without a measured list: Due soon waits until everything the page reads is `shown`. */
export function useDueSoonPageShown(address: string, shown: boolean) {
  useEffect(() => {
    if (shown) {
      dueSoonPageShown(address);
    }
  }, [address, shown]);
}
