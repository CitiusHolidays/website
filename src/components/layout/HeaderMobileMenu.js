"use client";

import { m, useReducedMotion } from "motion/react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useFocusTrap } from "@/components/motion-ui/overlay";
import { getPublicOffices } from "@/data/publicContacts";
import { getTrailsForHub } from "@/data/trails";
import { lockBodyScroll } from "@/lib/portal/lockBodyScroll";
import { PUBLIC_EASE_OUT } from "@/lib/publicInteractionMotion";
import Logo from "@/static/logos/logo-white.webp";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  useAnimatedIconTrigger,
  XIcon,
} from "../ui/AnimatedLucideIcons";
import { SignInDropdown } from "./HeaderSignInDropdown";
import { SACRED_PASSPORT_LINK } from "./sacredPassportLink";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2";
// An orange rule at the start edge marks the page the visitor is on.
const ACTIVE_RULE =
  "before:absolute before:inset-y-3 before:start-0 before:w-[3px] before:rounded-full before:bg-public-orange";
const OFFICES = getPublicOffices("contact");

function isActiveRoute(pathname, href) {
  return href === "/" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

// Rows arrive a beat after the sheet, one after another, so the list reads top to bottom.
function rowMotion(index, shouldReduceMotion) {
  if (shouldReduceMotion) {
    return {};
  }
  return {
    animate: { opacity: 1, transform: "translate3d(0, 0, 0)" },
    initial: { opacity: 0, transform: "translate3d(1rem, 0, 0)" },
    transition: { delay: 0.06 + index * 0.03, duration: 0.24, ease: PUBLIC_EASE_OUT },
  };
}

function MobileNavLink({ index, link, onClose, pathname, shouldReduceMotion }) {
  const active = isActiveRoute(pathname, link.href);
  return (
    <m.div {...rowMotion(index, shouldReduceMotion)}>
      <Link
        aria-current={pathname === link.href ? "page" : undefined}
        className={`relative flex min-h-12 w-full items-center rounded-lg ps-4 pe-3 font-heading font-semibold text-[1.375rem] leading-tight tracking-tight transition-colors ${FOCUS_RING} ${
          active ? `text-white ${ACTIVE_RULE}` : "text-white/75 hover:text-white"
        }`}
        data-active={active ? "true" : "false"}
        href={link.href}
        onClick={onClose}
      >
        {link.label}
      </Link>
    </m.div>
  );
}

function TrailLink({ href, label, onClose, pathname }) {
  const active = pathname === href;
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={`flex min-h-11 w-full items-center rounded-lg px-3 py-2 text-[0.9375rem] transition-colors ${FOCUS_RING} ${
        active ? "font-semibold text-white" : "text-white/70 hover:text-white"
      }`}
      href={href}
      onClick={onClose}
    >
      {label}
    </Link>
  );
}

function OfficeLines() {
  return (
    <section aria-labelledby="mobile-menu-offices" className="mt-8 border-white/10 border-t pt-6">
      <h2 className="font-heading font-semibold text-base text-white" id="mobile-menu-offices">
        Call an office
      </h2>
      <ul className="mt-2">
        {OFFICES.map((office) => (
          <li key={office.id}>
            <a
              className={`flex min-h-11 items-center justify-between gap-4 rounded-lg text-sm transition-colors hover:text-white ${FOCUS_RING}`}
              href={`tel:${office.dialPhone}`}
            >
              <span className="font-medium text-white">{office.city}</span>
              <span className="text-white/70 tabular-nums">{office.displayPhone}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MobileAccountActions({ canAccessPortal, isPending, onClose, onLogout, user }) {
  if (isPending) {
    return (
      <div
        aria-busy="true"
        className="flex min-h-11 items-center rounded-xl border border-white/15 px-4 text-sm text-white/70"
        role="status"
      >
        Checking your account…
      </div>
    );
  }

  if (!user) {
    return <SignInDropdown isScrolled={false} onSelect={onClose} variant="mobile" />;
  }

  const handleLogout = () => {
    onLogout();
    onClose();
  };

  return (
    <div>
      <div className="mb-2 flex min-h-11 items-center gap-3 px-1">
        {user.image ? (
          <Image
            alt={user.name || "User"}
            className="rounded-full"
            height={32}
            src={user.image}
            width={32}
          />
        ) : (
          <div className="flex size-8 items-center justify-center rounded-full bg-public-orange">
            <span className="font-bold text-sm text-white">
              {user.name?.charAt(0)?.toUpperCase() || "U"}
            </span>
          </div>
        )}
        <span className="min-w-0 truncate font-medium text-sm text-white">
          {user.name || user.email || "Your account"}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Link
          className="flex min-h-11 items-center justify-center rounded-xl border border-white/15 px-3 text-center font-semibold text-sm text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2"
          href="/account"
          onClick={onClose}
        >
          My Account
        </Link>
        {canAccessPortal ? (
          <Link
            className="flex min-h-11 items-center justify-center rounded-xl border border-white/15 px-3 text-center font-semibold text-sm text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2"
            href="/portal"
            onClick={onClose}
          >
            Employee Portal
          </Link>
        ) : null}
      </div>
      <button
        className="mt-1 flex min-h-11 w-full items-center justify-center rounded-xl px-4 font-semibold text-red-200 text-sm transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2"
        onClick={handleLogout}
        type="button"
      >
        Sign Out
      </button>
    </div>
  );
}

export function HeaderMobileMenu({
  isOpen,
  isPending = false,
  onClose,
  navLinks,
  user,
  canAccessPortal,
  onLogout,
  pathname = "/",
  id = "public-mobile-menu",
}) {
  const surfaceRef = useRef(null);
  const closeRef = useRef(null);
  const closeIconRef = useRef(null);
  const closeIconTrigger = useAnimatedIconTrigger(closeIconRef);
  const planIconRef = useRef(null);
  const planIconTrigger = useAnimatedIconTrigger(planIconRef);
  const shouldReduceMotion = !!useReducedMotion();
  const transition = {
    duration: shouldReduceMotion ? 0 : 0.22,
    ease: PUBLIC_EASE_OUT,
  };

  useFocusTrap({
    active: isOpen,
    container: surfaceRef,
    inertSiblingsOf: surfaceRef,
    initialFocus: closeRef,
    onEscape: onClose,
  });

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    return lockBodyScroll();
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const trailsActive = isActiveRoute(pathname, "/pilgrimage");
  const leadingLinks = navLinks.slice(0, 4);
  const trailingLinks = navLinks.slice(4);

  return (
    <m.div
      animate={{ opacity: 1 }}
      aria-label="Mobile navigation"
      aria-modal="true"
      className="fixed inset-0 z-[60] bg-public-night/55"
      exit={{ opacity: 0 }}
      id={id}
      initial={{ opacity: 0 }}
      ref={surfaceRef}
      role="dialog"
      tabIndex={-1}
      transition={transition}
    >
      <m.div
        animate={{ transform: "translate3d(0, 0, 0)" }}
        className="ml-auto flex h-[100dvh] w-[min(84vw,24rem)] flex-col overflow-hidden border-white/10 border-l bg-[linear-gradient(180deg,var(--color-public-blue)_-40%,var(--color-public-night)_45%)] text-white shadow-[-24px_0_64px_-24px_rgb(4_12_48/0.6)]"
        data-mobile-menu-sheet=""
        exit={{ transform: shouldReduceMotion ? "none" : "translate3d(100%, 0, 0)" }}
        initial={{ transform: shouldReduceMotion ? "none" : "translate3d(100%, 0, 0)" }}
        transition={transition}
      >
        <div className="flex shrink-0 items-center justify-between ps-[max(1.25rem,var(--safe-area-inset-left))] pe-[max(0.75rem,var(--safe-area-inset-right))] pt-[max(0.75rem,var(--safe-area-inset-top))] pb-2">
          <Link
            aria-label="Citius Holidays home"
            className={`flex min-h-11 items-center rounded-md ${FOCUS_RING}`}
            href="/"
            onClick={onClose}
          >
            <Image alt="" className="h-auto w-[6.5rem]" height={40} src={Logo} width={112} />
          </Link>
          <button
            aria-label="Close menu"
            className={`grid min-h-11 min-w-11 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white ${FOCUS_RING}`}
            onClick={onClose}
            ref={closeRef}
            type="button"
            {...closeIconTrigger}
          >
            <XIcon aria-hidden="true" ref={closeIconRef} size={24} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain ps-[max(0.75rem,var(--safe-area-inset-left))] pe-[max(1.25rem,var(--safe-area-inset-right))] pt-2 pb-6">
          <nav aria-label="Primary">
            {leadingLinks.map((link, index) => (
              <MobileNavLink
                index={index}
                key={link.href}
                link={link}
                onClose={onClose}
                pathname={pathname}
                shouldReduceMotion={shouldReduceMotion}
              />
            ))}

            <m.div {...rowMotion(leadingLinks.length, shouldReduceMotion)}>
              <details className="group/trails" data-active={trailsActive ? "true" : "false"}>
                <summary
                  className={`relative flex min-h-12 cursor-pointer list-none items-center justify-between rounded-lg ps-4 pe-3 font-heading font-semibold text-[1.375rem] leading-tight tracking-tight transition-colors [&::-webkit-details-marker]:hidden ${FOCUS_RING} ${
                    trailsActive ? `text-white ${ACTIVE_RULE}` : "text-white/75 hover:text-white"
                  }`}
                >
                  Spiritual Trails
                  <ChevronDownIcon
                    aria-hidden="true"
                    className="text-white/60 transition-transform duration-200 group-open/trails:rotate-180 motion-reduce:transition-none"
                    size={20}
                  />
                </summary>
                <div className="ms-4 mt-1 mb-2 border-white/15 border-s ps-2">
                  <TrailLink
                    href="/pilgrimage"
                    label="All trails"
                    onClose={onClose}
                    pathname={pathname}
                  />
                  <TrailLink {...SACRED_PASSPORT_LINK} onClose={onClose} pathname={pathname} />
                  {getTrailsForHub().map((trail) => (
                    <TrailLink
                      href={`/pilgrimage/${trail.slug}`}
                      key={trail.slug}
                      label={trail.status === "comingSoon" ? `${trail.title} · soon` : trail.title}
                      onClose={onClose}
                      pathname={pathname}
                    />
                  ))}
                </div>
              </details>
            </m.div>

            {trailingLinks.map((link, index) => (
              <MobileNavLink
                index={leadingLinks.length + 1 + index}
                key={link.href}
                link={link}
                onClose={onClose}
                pathname={pathname}
                shouldReduceMotion={shouldReduceMotion}
              />
            ))}
          </nav>

          <div className="ps-4">
            <OfficeLines />
          </div>
        </div>

        <div
          className="shrink-0 border-white/10 border-t bg-public-night/80 ps-[max(1.25rem,var(--safe-area-inset-left))] pe-[max(1.25rem,var(--safe-area-inset-right))] pt-4 pb-[max(1rem,var(--safe-area-inset-bottom))]"
          data-mobile-menu-sticky=""
        >
          <Link
            className="group/plan flex min-h-12 w-full items-center justify-between rounded-full bg-public-orange ps-6 pe-2 font-semibold text-public-night transition-colors hover:bg-public-lime focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
            href="/contact"
            onClick={onClose}
            {...planIconTrigger}
          >
            Plan your trip
            <span className="grid size-9 place-items-center rounded-full bg-public-night text-white">
              <ArrowRightIcon aria-hidden="true" ref={planIconRef} size={18} />
            </span>
          </Link>

          <div className="mt-3">
            <MobileAccountActions
              canAccessPortal={canAccessPortal}
              isPending={isPending}
              onClose={onClose}
              onLogout={onLogout}
              user={user}
            />
          </div>
        </div>
      </m.div>
    </m.div>
  );
}
