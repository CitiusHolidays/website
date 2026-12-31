"use client";

import Link from "next/link";
import { HomeEmptyLine, HomeSection } from "./HomeSection";
import { formatTotal } from "./homeFormat";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";

/** How far the travellers and the money are. Each row opens the list of what is still missing. */
export function HomeReadiness({ note, rows }) {
  if (!rows.length) {
    return <HomeEmptyLine>No travellers to prepare yet.</HomeEmptyLine>;
  }
  return (
    <HomeSection note={note} title="Operations readiness">
      <ul className="mt-2 divide-y divide-brand-border">
        {rows.map(({ href, label, missing, partial, percent, words }) => (
          <li key={label}>
            <Link
              className="group grid min-h-14 gap-1.5 py-2.5 text-sm"
              href={href}
              prefetch={false}
            >
              <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="text-brand-dark group-hover:text-citius-blue group-hover:underline">
                  {label}
                </span>
                <span className="flex items-baseline gap-x-3 tabular-nums">
                  <span className={META}>{words}</span>
                  <span className="font-medium text-brand-dark">
                    {missing === null ? `${percent}%` : `${formatTotal(missing, !partial)} missing`}
                  </span>
                </span>
              </span>
              <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-brand-light">
                <span
                  className="block h-full rounded-full bg-brand-dark/55"
                  style={{ width: `${percent}%` }}
                />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}

/** The people who share a role with the reader. */
export function HomeTeam({ people }) {
  if (!people.length) {
    return <HomeEmptyLine>Nobody else shares your role yet.</HomeEmptyLine>;
  }
  return (
    <HomeSection link={{ all: "people", href: "/portal/team" }} title="My team">
      <ul className="mt-2 divide-y divide-brand-border">
        {people.map(({ function: work, id, location, name }) => (
          <li
            className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 py-2 text-sm"
            key={id}
          >
            <span className="font-medium text-brand-dark">{name}</span>
            <span className={META}>{[work, location].filter(Boolean).join(", ")}</span>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
