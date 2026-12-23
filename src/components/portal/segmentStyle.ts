/**
 * The one look of a switch between views of a page: grey track, white active segment, ink label. Tabs,
 * toggles, radios and links keep their own semantics and share only this.
 */
export const SEGMENT_TRACK =
  "inline-flex max-w-full justify-self-start gap-0.5 overflow-x-auto rounded-lg bg-brand-light p-0.5";

/** Shares the whole width between the segments. */
export const SEGMENT_TRACK_WIDE =
  "grid w-full auto-cols-fr grid-flow-col gap-0.5 rounded-lg bg-brand-light p-0.5";

/** Shares a phone's width, so long labels wrap instead of running off it. */
export const SEGMENT_TRACK_PHONE_WIDE =
  "inline-flex max-w-full gap-0.5 justify-self-start rounded-lg bg-brand-light p-0.5 max-md:grid max-md:w-full max-md:auto-cols-fr max-md:grid-flow-col";

const SEGMENT =
  "portal-press inline-flex min-h-9 pointer-coarse:min-h-11 shrink-0 items-center justify-center rounded-md border font-medium max-md:min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 data-disabled:cursor-not-allowed data-disabled:opacity-50";

export function segmentStyle(selected: boolean) {
  return `${SEGMENT} ${
    selected
      ? "border-brand-border bg-white text-brand-dark"
      : "border-transparent text-brand-muted hover:text-brand-dark"
  }`;
}
