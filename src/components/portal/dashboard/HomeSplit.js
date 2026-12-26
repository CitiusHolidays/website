"use client";

import Link from "next/link";
import { useState } from "react";
import { PortalTabs } from "@/components/portal/PortalTabs";
import { HomeSection } from "./HomeSection";
import { formatCount } from "./homeFormat";

/** Greys from strong to pale: the parts are shares of one whole, and every part is named. */
const SHADES = [
  "bg-brand-dark",
  "bg-brand-dark/75",
  "bg-brand-dark/55",
  "bg-brand-dark/40",
  "bg-brand-dark/25",
  "bg-brand-dark/15",
];
/** A pipeline stage brings the colour it has on every other screen. */
const partFill = (part, index) => part.fill ?? SHADES[Math.min(index, SHADES.length - 1)];

function SplitRow({ index, part }) {
  const content = (
    <>
      <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${partFill(part, index)}`} />
      <span className="min-w-0 flex-1 text-brand-dark">{part.name}</span>
      {part.detail ? (
        <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {part.detail}
        </span>
      ) : null}
      <span className="font-medium text-brand-dark tabular-nums">{formatCount(part.count)}</span>
    </>
  );
  const className = "flex min-h-9 items-center gap-2.5 text-sm max-lg:min-h-11";
  return (
    <li>
      {part.href ? (
        <Link
          className={`${className} hover:text-citius-blue hover:underline`}
          href={part.href}
          prefetch={false}
        >
          {content}
        </Link>
      ) : (
        <div className={className}>{content}</div>
      )}
    </li>
  );
}

function SplitBar({ parts }) {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  if (!total) {
    return <p className="mt-4 text-brand-muted text-sm">Nothing to count yet.</p>;
  }
  return (
    <>
      <div aria-hidden className="mt-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        {parts.map((part, index) =>
          part.count ? (
            <span
              className={`min-w-1 ${partFill(part, index)}`}
              key={part.name}
              style={{ flexBasis: 0, flexGrow: part.count }}
            />
          ) : null
        )}
      </div>
      <ul className="mt-3">
        {parts.map((part, index) => (
          <SplitRow index={index} key={part.name} part={part} />
        ))}
      </ul>
    </>
  );
}

/** A whole and its parts. Several splits of the same whole share one place behind tabs. */
export function HomeSplit({ link, note, tabs, title }) {
  const [chosen, setChosen] = useState("");
  const active = tabs.find((tab) => tab.id === chosen) ?? tabs[0];

  return (
    <HomeSection link={link} note={note} title={title}>
      {tabs.length > 1 ? (
        <PortalTabs
          ariaLabel={title}
          className="mt-3"
          items={tabs}
          onValueChange={setChosen}
          panelClassName=""
          value={active.id}
          wide
        >
          <SplitBar parts={active.parts} />
        </PortalTabs>
      ) : (
        <SplitBar parts={active.parts} />
      )}
    </HomeSection>
  );
}
