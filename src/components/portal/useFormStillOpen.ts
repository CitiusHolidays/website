import { useEffect, useRef } from "react";

/**
 * Tells a save that failed whether its form is still there to say so. The form may have been closed,
 * or the page left, while it was on its way; then only a notice can. `form` names the open one.
 */
export function useFormStillOpen(form: string | null) {
  const openRef = useRef<string | null>(null);
  useEffect(() => {
    openRef.current = form;
    return () => {
      openRef.current = null;
    };
  }, [form]);
  return (name: string | null) => name !== null && openRef.current === name;
}
