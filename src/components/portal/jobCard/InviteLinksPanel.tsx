// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useEffect, useRef, useState } from "react";
import { PortalCopyButton } from "@/components/motion-ui/copy-button";
import { Button } from "@/components/ui/application-button";
import { focusInviteList } from "./focusInviteList";
import type { InviteLink, InviteLinks } from "./useInviteLinks";

/** Later than a question leaves (docs/TRANSITION_POLICY.md: 150ms). It would give the focus to "Done", which is gone. */
const QUESTION_GONE_MS = 300;

const META = "text-[length:var(--portal-meta-size)]";

const linkCount = (count: number) => `${count} invite ${count === 1 ? "link" : "links"}`;

function LinkRow({ link }: { link: InviteLink }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className="min-w-0">
        <span className="block break-words font-medium text-brand-dark">{link.fullName}</span>
        <span className={`block break-all text-brand-muted ${META}`}>
          {link.url === null ? link.ended : link.url}
        </span>
      </span>
      {link.url === null ? null : (
        <PortalCopyButton
          aria-label={`Copy the link of ${link.fullName}`}
          className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 shrink-0 justify-center"
          value={link.url}
        />
      )}
    </li>
  );
}

function Links({
  links,
  onDone,
}: {
  links: readonly InviteLink[];
  onDone: (sure: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The button that made them is gone, and they are what comes next.
  useEffect(() => {
    headingRef.current?.focus();
    return () => {
      // The panel goes with its own button in it: at once, or while the question before it still leaves.
      setTimeout(focusInviteList);
      setTimeout(focusInviteList, QUESTION_GONE_MS);
    };
  }, []);
  const working = links.filter(({ url }) => url !== null);
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(
        working.map(({ fullName, url }) => `${fullName}: ${url}`).join("\n")
      );
      setCopied(true);
      setRefused(false);
    } catch {
      // The browser can refuse the clipboard; the links stay listed to copy by hand.
      setCopied(false);
      setRefused(true);
    }
  };
  return (
    <section
      aria-label="Invite links"
      className="mb-5 rounded-[var(--portal-control-radius)] border border-brand-border px-4 py-3 starting:opacity-0 transition-opacity duration-(--portal-t-state)"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <h4
            className="scroll-mt-40 font-semibold text-brand-dark text-sm outline-none"
            ref={headingRef}
            tabIndex={-1}
          >
            {linkCount(working.length)}, shown only now
          </h4>
          <p className={`mt-0.5 text-pretty text-brand-muted ${META}`}>
            Send each traveller their own. It works once, for up to 30 days, and ends if their email
            address is changed.
          </p>
        </div>
        <div className="flex gap-2">
          {working.length > 0 ? (
            <Button className="portal-small-btn" onClick={copyAll} type="button">
              Copy all
            </Button>
          ) : null}
          <Button className="portal-small-btn" onClick={() => onDone(copied)} type="button">
            Done
          </Button>
        </div>
      </div>
      <p className={`mt-1 text-brand-muted empty:hidden ${META}`} role="status">
        {copied ? "Links copied." : ""}
      </p>
      {refused ? (
        <p className="mt-1 text-portal-danger text-sm" role="alert">
          The links could not be copied. Copy them from the list instead.
        </p>
      ) : null}
      <ul className="mt-2 max-h-96 divide-y divide-brand-border overflow-y-auto border-brand-border border-t">
        {links.map((link) => (
          <LinkRow key={link.travellerId} link={link} />
        ))}
      </ul>
    </section>
  );
}

/** The links just made, to copy into a message. They are never in the address, a log or the server. */
export function InviteLinksPanel({
  links: { error, forget, links, requestClose, round },
}: {
  links: InviteLinks;
}) {
  return (
    <>
      {error ? (
        <p className="mb-4 text-portal-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
      {links.length > 0 ? (
        <Links key={round} links={links} onDone={(sure) => (sure ? forget() : requestClose())} />
      ) : null}
    </>
  );
}
