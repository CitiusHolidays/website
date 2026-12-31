import type { ReactNode } from "react";

/** The game's own small set of icons, drawn as in the approved version. */
const PATHS = {
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  board: <path d="M5 20v-7M12 20V5M19 20v-10" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  done: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  flag: <path d="M6 21V4M6 4h11l-2.5 4L17 12H6" />,
  flame: <path d="M12 3c3 4 5 6.5 5 10a5 5 0 0 1-10 0c0-3.5 2-6 5-10z" />,
  grow: <path d="M9 4H4v5M15 20h5v-5M4 4l6 6M20 20l-6-6" />,
  minus: <path d="M5 12h14" />,
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={name === "arrow" ? 2.2 : 1.8}
      viewBox="0 0 24 24"
      width={size}
    >
      {PATHS[name]}
    </svg>
  );
}
