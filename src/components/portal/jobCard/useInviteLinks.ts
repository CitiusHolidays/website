"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { useRef, useState } from "react";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { OFFLINE_MESSAGE, useOffline } from "@/components/portal/travellerApp/useOffline";
import { errorWords } from "@/lib/portal/errorWords";
import { newInviteToken } from "./customerInviteTokens";
import type { InviteRow, InviteTraveller, TravellerId } from "./inviteStates";

/** As many as the server makes in one call. */
const BATCH = 50;

interface MadeLink {
  expiresAt: number;
  fullName: string;
  inviteId: string;
  travellerId: TravellerId;
  url: string;
}

/** A link on screen. `ended` says why it no longer works, and then its address is gone. */
export type InviteLink = Pick<MadeLink, "fullName" | "travellerId"> &
  ({ ended: null; url: string } | { ended: string; url: null });

const LEAVE = {
  cancelLabel: "Stay here",
  confirmLabel: "Leave without them",
  message:
    "They are shown only now and cannot be shown again. For anyone you have not sent theirs, you would make a new one.",
  title: "Leave without these links?",
};

const errorText = (cause: unknown) =>
  (cause instanceof ConvexError && errorWords(cause)) || "The links could not be made. Try again.";

type CreateInvites = ReturnType<typeof useMutation<typeof api.customerTripInvites.createInvites>>;

/**
 * One single-use link each, added to `made` as every batch comes back, so a batch that fails stops the
 * rest and loses none. The browser makes the tokens and sends only their hashes: the links exist here
 * and nowhere else.
 */
async function makeLinks(
  createInvites: CreateInvites,
  jobCardId: string,
  chosen: readonly InviteTraveller[],
  made: MadeLink[]
) {
  for (let start = 0; start < chosen.length; start += BATCH) {
    const slice = chosen.slice(start, start + BATCH);
    // biome-ignore lint/performance/noAwaitInLoops: batches go one at a time so a failure stops the rest
    const tokens = await Promise.all(
      slice.map(async (one) => ({ ...(await newInviteToken()), one }))
    );
    const created = await createInvites({
      channel: "link",
      invites: tokens.map(({ hash, one }) => ({ tokenHash: hash, travellerId: one.travellerId })),
      jobCardId,
    });
    const invites = new Map(created.map((invite) => [invite.travellerId, invite]));
    for (const { one, token } of tokens) {
      const invite = invites.get(one.travellerId);
      if (invite) {
        made.push({
          ...invite,
          fullName: one.fullName,
          url: `${window.location.origin}/app/invite#token=${token}`,
        });
      }
    }
  }
}

/** Why a link on screen no longer works, from the traveller's newest invite. */
function endedBy(link: MadeLink, row: InviteRow | undefined) {
  if (!row) {
    return "No longer on this trip";
  }
  const { invite } = row;
  if (invite?.id === link.inviteId) {
    if (invite.status === "claimed") {
      return "Used: they opened the app";
    }
    return invite.status === "pending" ? null : "This link has ended. Make a new one";
  }
  return invite && invite.expiresAt > link.expiresAt ? "A newer invite replaced this link" : null;
}

/** The links made here, kept until the person lets go of them or agrees to leave without them. */
export function useInviteLinks(jobCardId: string, rows: readonly InviteRow[]) {
  const createInvites = useMutation(api.customerTripInvites.createInvites);
  const offline = useOffline();
  const [made, setMade] = useState<MadeLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** How often links were made, so the page can go to them each time. */
  const [round, setRound] = useState(0);
  const working = useRef(false);
  const forget = () => {
    setMade([]);
    setError("");
  };
  const byId = new Map(rows.map((row) => [row.travellerId, row]));
  const links = made.map((link): InviteLink => {
    const ended = endedBy(link, byId.get(link.travellerId));
    const { fullName, travellerId, url } = link;
    return ended === null
      ? { ended, fullName, travellerId, url }
      : { ended, fullName, travellerId, url: null };
  });
  const { requestClose } = useUnsavedChangesGuard({
    busy: () => busy,
    close: forget,
    question: LEAVE,
    unsaved: links.some(({ url }) => url !== null),
  });
  /** Answers with the travellers who have a link now. */
  const make = async (chosen: readonly InviteTraveller[]) => {
    if (working.current) {
      return [];
    }
    if (offline) {
      setError(OFFLINE_MESSAGE);
      return [];
    }
    working.current = true;
    setBusy(true);
    setError("");
    const fresh: MadeLink[] = [];
    try {
      await makeLinks(createInvites, jobCardId, chosen, fresh);
    } catch (cause) {
      setError(errorText(cause));
    }
    const done = new Set(fresh.map(({ travellerId }) => travellerId));
    working.current = false;
    setBusy(false);
    if (fresh.length > 0) {
      setMade((now) => [...fresh, ...now.filter(({ travellerId }) => !done.has(travellerId))]);
      setRound((count) => count + 1);
    }
    return [...done];
  };
  return { busy, error, forget, links, make, requestClose, round };
}

export type InviteLinks = ReturnType<typeof useInviteLinks>;
