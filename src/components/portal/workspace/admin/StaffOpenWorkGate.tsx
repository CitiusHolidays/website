"use client";

import { api } from "@convex/_generated/api";
import { useQuery_experimental } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { errorWords } from "@/lib/portal/errorWords";

type OpenWork = NonNullable<FunctionReturnType<typeof api.crm.staff.getOpenWork>>;

/**
 * The server's refusal names every kind of open work. The dialog lists the same work with links, so
 * there its first line is enough.
 */
export async function refusedInOneLine<Result>(deletion: Promise<Result>) {
  try {
    return await deletion;
  } catch (cause) {
    const [firstLine] = errorWords(cause)?.split("\n") ?? [];
    throw firstLine ? new ConvexError(firstLine) : cause;
  }
}

function OpenWorkGroup({ group }: { group: OpenWork["groups"][number] }) {
  const others = group.count - group.items.length;
  return (
    <li className="border-brand-border border-t py-3 last:pb-0">
      <p className="font-medium text-brand-dark">{group.heading}</p>
      <ul className="mt-1">
        {group.items.map((item) => (
          <li key={item.href + item.label}>
            <a
              className="inline-flex min-h-7 max-w-full items-center break-words text-citius-blue underline-offset-2 hover:underline max-md:min-h-11"
              href={item.href}
              rel="noopener"
              target="_blank"
            >
              {item.label}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ))}
        {others > 0 ? (
          <li className="text-brand-muted">
            {group.more ? `More than ${others} others` : `${others} more`}
          </li>
        ) : null}
      </ul>
      <p className="mt-1 text-pretty text-brand-muted">{group.handOver}</p>
    </li>
  );
}

function OpenWorkList({ work }: { work: OpenWork }) {
  return (
    <section aria-label="Open work" className="mt-4 text-sm leading-relaxed">
      <p className="mb-3 text-pretty text-brand-dark">
        {work.name} still has open work. Hand it over first. This list gets shorter as you do.
      </p>
      <ul>
        {work.groups.map((group) => (
          <OpenWorkGroup group={group} key={group.kind} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Holds the deletion of a staff member while they own open work, and lists that work with a link to
 * where each piece is handed over. The server refuses by the same rule, so when the list cannot be
 * read the question stays as it was.
 */
export function StaffOpenWorkGate({
  children,
  staffId,
}: {
  children: (state: { blocked: boolean; details: ReactNode }) => ReactNode;
  staffId: string;
}) {
  const answer = useQuery_experimental({
    args: { staffId },
    query: api.crm.staff.getOpenWork,
  });
  if (answer.status === "pending") {
    return children({
      blocked: true,
      details: (
        <p className="mt-4 flex items-center gap-2 text-brand-muted text-sm" role="status">
          <Loader2
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
            size={14}
          />
          Checking for open work…
        </p>
      ),
    });
  }
  const work = answer.status === "success" ? answer.data : null;
  return work && work.groups.length > 0
    ? children({ blocked: true, details: <OpenWorkList work={work} /> })
    : children({ blocked: false, details: null });
}
