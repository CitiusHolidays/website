/**
 * Layout tokens shared by the redesigned public pages (MICE set the pattern). FRAME is the page
 * column; the paper texture is the travel-doodle wash used behind light editorial sections.
 */

export const PUBLIC_FRAME = "mx-auto w-full max-w-[88rem] px-4 sm:px-6 lg:px-10";

export const PUBLIC_PAPER_TEXTURE =
  "pointer-events-none absolute inset-0 bg-[url('/gallery/bgmice.webp')] bg-[length:820px_auto] bg-center bg-repeat opacity-65 lg:bg-[length:1120px_auto]";

/** Big editorial section heading on light ground. */
export const PUBLIC_SECTION_TITLE =
  "text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),3.8vw,3.35rem)] text-public-night leading-[1.04] tracking-[-0.035em]";

/** The customer app's Citius blue, used as a page ground (Services hero, Contact). */
export const PUBLIC_APP_BLUE = "bg-[#102a83]";

/** Travel doodles at their drawn size; render twice on the app blue so the lines read. */
export const PUBLIC_DOODLE_LAYER =
  "pointer-events-none absolute inset-0 bg-[url('/gallery/bgfooter.webp')] bg-[length:1919px_auto] bg-top bg-repeat";
