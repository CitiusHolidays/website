"use client";

import Image from "next/image";
import Link from "next/link";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { Icon, type IconName } from "./icons";
import litLamp from "./lamp-lit.webp";
import unlitLamp from "./lamp-unlit.webp";
import styles from "./passport.module.css";

export const START = "/sacred-bharat";
export const PLACES = "/sacred-bharat/places";
export const PASSPORT = "/sacred-bharat/passport";
export const PLANNER = "/sacred-bharat/planner";
export const LEADERBOARD = "/sacred-bharat/leaderboard";

const TABS: readonly { href: string; icon: IconName; name: string }[] = [
  { href: PLACES, icon: "search", name: "Places" },
  { href: PASSPORT, icon: "flame", name: "My passport" },
  { href: PLANNER, icon: "flag", name: "Trip planner" },
  { href: LEADERBOARD, icon: "board", name: "Leaderboard" },
];

export function GameMenu({ current }: { current: string }) {
  // On a phone the menu is a bar at the bottom, and the site's footer makes room for it.
  useLayoutEffect(() => {
    const { body } = document;
    body.setAttribute("data-passport-menu", "");
    return () => body.removeAttribute("data-passport-menu");
  }, []);
  return (
    <nav aria-label="Passport" className={styles.menu} data-map-avoid="">
      <ul>
        {TABS.map(({ href, icon, name }) => (
          <li key={href}>
            <Link aria-current={href === current ? "page" : undefined} href={href}>
              <Icon name={icon} />
              <span>{name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The first screen of a visit keeps the focus where the browser put it. */
let isFirstScreen = true;

/** The heading of a screen. Moving to another screen puts the focus here, as a page load would. */
export function ScreenTitle({ children }: { children: ReactNode }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (isFirstScreen) {
      isFirstScreen = false;
    } else {
      titleRef.current?.focus({ preventScroll: true });
    }
  }, []);
  return (
    <h1 ref={titleRef} tabIndex={-1}>
      {children}
    </h1>
  );
}

export function ScreenBand({
  current,
  text,
  title,
}: {
  current: string;
  text: string;
  title: string;
}) {
  return (
    <section className={styles.band}>
      <GameMenu current={current} />
      <ScreenTitle>{title}</ScreenTitle>
      <p>{text}</p>
    </section>
  );
}

export type LampLook = "lit" | "planned" | "unlit";

const LAMP_CLASSES = {
  lit: `${styles.lamp} ${styles.lampLit}`,
  planned: `${styles.lamp} ${styles.lampPlanned}`,
  unlit: styles.lamp,
};

export function LampPicture({ look }: { look: LampLook }) {
  return (
    <span aria-hidden="true" className={LAMP_CLASSES[look]}>
      <Image alt="" height={56} src={unlitLamp} unoptimized width={56} />
      <Image alt="" height={56} src={litLamp} unoptimized width={56} />
    </span>
  );
}

export function GoArrow() {
  return (
    <span className={styles.goArrow}>
      <Icon name="arrow" size={15} />
    </span>
  );
}
