"use client";

import Image from "next/image";
import { useId, useRef, useState } from "react";
import { ChevronDownIcon, useAnimatedIconTrigger } from "./AnimatedLucideIcons";

function initialsOf(name) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("");
}

/** The member's photograph in a circle, or their initials on Citius blue. */
function ProfileAvatar({ member }) {
  return (
    <div className="relative size-[min(4rem,20vw)] shrink-0 overflow-hidden rounded-full bg-[#102a83] ring-1 ring-public-ink/10 sm:size-24">
      {member.image ? (
        <Image
          alt={member.name}
          className="object-cover"
          fill
          sizes="(max-width: 639px) 64px, 96px"
          src={member.image}
        />
      ) : (
        <span className="grid size-full place-items-center font-heading font-semibold text-2xl text-white">
          {initialsOf(member.name)}
        </span>
      )}
    </div>
  );
}

function ReadMoreButton({ biographyId, chevronRef, chevronTrigger, isExpanded, onToggle }) {
  return (
    <button
      aria-controls={biographyId}
      aria-expanded={isExpanded}
      className="mt-2 -ml-1 inline-flex min-h-11 items-center gap-1 self-start rounded-full px-1 font-semibold text-public-blue text-sm transition-colors duration-150 hover:text-public-orange-ink focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2 active:opacity-80"
      onClick={onToggle}
      type="button"
      {...chevronTrigger}
    >
      <span>{isExpanded ? "Show Less" : "Read More"}</span>
      <span
        aria-hidden="true"
        className="transition-transform duration-150 motion-reduce:transition-none"
        style={{ transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)" }}
      >
        <ChevronDownIcon ref={chevronRef} size={16} />
      </span>
    </button>
  );
}

/**
 * A director's profile: their photograph in a circle, the name, and a biography that opens on
 * request. No card around it; the page's spacing does the separating.
 */
export default function TeamMember({ member }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const chevronRef = useRef(null);
  const chevronTrigger = useAnimatedIconTrigger(chevronRef);
  const biographyId = `${useId().replaceAll(":", "")}-biography`;
  const toggleExpanded = () => setIsExpanded((current) => !current);
  const isLongBiography = member.bio.length > 200;

  return (
    <article className="flex h-full flex-col text-public-ink">
      <div className="flex items-center gap-[min(1rem,5vw)] sm:block">
        <ProfileAvatar member={member} />
        <h3 className="min-w-0 font-heading font-semibold text-public-night text-xl tracking-[-0.02em] sm:mt-5">
          {member.name}
        </h3>
      </div>
      {member.position ? (
        <p className="mt-1 font-medium text-public-orange-ink text-sm">{member.position}</p>
      ) : null}

      {/* The collapsed biography is clamped rather than height-animated, so expanding it is
            a discrete state change with no layout animation. */}
      <p
        className={`mt-3 text-pretty text-[0.95rem] text-public-muted leading-7 ${
          isLongBiography && !isExpanded ? "line-clamp-4" : ""
        }`}
        id={biographyId}
      >
        {member.bio}
      </p>

      {isExpanded && member.quote ? (
        <blockquote className="public-enter mt-6">
          <p className="text-pretty font-heading font-medium text-[#102a83] text-lg leading-snug">
            &ldquo;{member.quote}&rdquo;
          </p>
          {member.quoteAuthor ? (
            <p className="mt-2 text-public-muted text-sm">- {member.quoteAuthor}</p>
          ) : null}
        </blockquote>
      ) : null}

      {isLongBiography ? (
        <ReadMoreButton
          biographyId={biographyId}
          chevronRef={chevronRef}
          chevronTrigger={chevronTrigger}
          isExpanded={isExpanded}
          onToggle={toggleExpanded}
        />
      ) : null}
    </article>
  );
}
