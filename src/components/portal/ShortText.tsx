import type { ShortTextValue } from "@/lib/portal/shortText";

/**
 * A short text that keeps its whole one: on hover, and as the only thing a screen reader reads. The
 * hover text sits on the hidden part, so it is not read a second time. By touch the whole text is in
 * the record. Plain text when nothing was shortened.
 */
export function ShortText({ full, short }: ShortTextValue) {
  if (full === short) {
    return short;
  }
  return (
    <>
      <span aria-hidden className="md:whitespace-nowrap" title={full}>
        {short}
      </span>
      <span className="sr-only">{full}</span>
    </>
  );
}
